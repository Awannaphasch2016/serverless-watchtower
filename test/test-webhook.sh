#!/bin/bash

# Test Webhook Script for Serverless Watchtower
# Usage: ./test-webhook.sh [webhook-url] [webhook-secret]

set -e

WEBHOOK_URL=${1:-"https://your-api-gateway-id.execute-api.us-east-1.amazonaws.com/webhook"}
WEBHOOK_SECRET=${2:-"your-webhook-secret"}

echo "🧪 Testing Serverless Watchtower Webhook"
echo "URL: $WEBHOOK_URL"
echo ""

# Test payload mimicking GitHub webhook
TEST_PAYLOAD=$(cat << 'EOF'
{
  "ref": "refs/heads/main",
  "repository": {
    "name": "spec-cli",
    "default_branch": "main"
  },
  "head_commit": {
    "id": "abc123def456789",
    "message": "Test deployment via webhook",
    "url": "https://github.com/test/spec-cli/commit/abc123def456789",
    "author": {
      "name": "Test User"
    }
  },
  "after": "abc123def456789"
}
EOF
)

echo "📦 Test payload:"
echo "$TEST_PAYLOAD" | jq .
echo ""

# Generate signature
SIGNATURE=$(echo -n "$TEST_PAYLOAD" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | sed 's/^.* //')

echo "🔐 Generated signature: sha256=$SIGNATURE"
echo ""

# Send webhook request
echo "🚀 Sending webhook request..."

RESPONSE=$(curl -s -w "\n%{http_code}" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "X-GitHub-Event: push" \
  -H "X-Hub-Signature-256: sha256=$SIGNATURE" \
  -d "$TEST_PAYLOAD" \
  "$WEBHOOK_URL")

# Parse response
HTTP_STATUS=$(echo "$RESPONSE" | tail -n1)
RESPONSE_BODY=$(echo "$RESPONSE" | head -n -1)

echo "📊 Response Status: $HTTP_STATUS"
echo "📄 Response Body:"
echo "$RESPONSE_BODY" | jq . 2>/dev/null || echo "$RESPONSE_BODY"
echo ""

# Evaluate result
if [ "$HTTP_STATUS" -eq 200 ]; then
  echo "✅ Webhook test PASSED"

  # Wait a moment, then check deployment status
  echo ""
  echo "⏳ Waiting 5 seconds before checking deployment status..."
  sleep 5

  # Extract status URL (assuming it's the same base as webhook)
  STATUS_URL="${WEBHOOK_URL%/webhook}/status/spec-cli"

  echo "🔍 Checking deployment status at: $STATUS_URL"

  STATUS_RESPONSE=$(curl -s "$STATUS_URL" 2>/dev/null || echo '{"error": "Status endpoint not accessible"}')
  echo "📊 Deployment Status:"
  echo "$STATUS_RESPONSE" | jq . 2>/dev/null || echo "$STATUS_RESPONSE"

else
  echo "❌ Webhook test FAILED"
  echo "Check the following:"
  echo "  - Webhook URL is correct"
  echo "  - Webhook secret matches Lambda environment variable"
  echo "  - Lambda function is deployed and accessible"
  echo "  - CloudWatch logs for error details"
fi

echo ""
echo "📋 Additional tests to perform:"
echo "1. Check CloudWatch logs: /aws/lambda/serverless-watchtower-dev-webhook"
echo "2. Verify ECS task definition updates"
echo "3. Monitor ECS service deployments"
echo "4. Check DynamoDB for deployment records"
echo "5. Verify SNS notifications (if configured)"

# Test invalid signature
echo ""
echo "🔒 Testing invalid signature handling..."

INVALID_RESPONSE=$(curl -s -w "\n%{http_code}" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "X-GitHub-Event: push" \
  -H "X-Hub-Signature-256: sha256=invalid_signature" \
  -d "$TEST_PAYLOAD" \
  "$WEBHOOK_URL")

INVALID_HTTP_STATUS=$(echo "$INVALID_RESPONSE" | tail -n1)
INVALID_RESPONSE_BODY=$(echo "$INVALID_RESPONSE" | head -n -1)

if [ "$INVALID_HTTP_STATUS" -eq 401 ]; then
  echo "✅ Invalid signature correctly rejected (401)"
else
  echo "❌ Invalid signature test failed (expected 401, got $INVALID_HTTP_STATUS)"
  echo "Response: $INVALID_RESPONSE_BODY"
fi

echo ""
echo "🎯 Test complete!"