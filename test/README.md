# Testing Serverless Watchtower

This directory contains testing tools and procedures for validating the Serverless Watchtower deployment.

## Test Scripts

### test-webhook.sh

Tests the webhook endpoint functionality including:
- Payload parsing and validation
- Signature verification
- ECS service trigger
- Error handling

**Usage:**
```bash
./test-webhook.sh [webhook-url] [webhook-secret]
```

**Example:**
```bash
./test-webhook.sh "https://abc123.execute-api.us-east-1.amazonaws.com/webhook" "your-secret"
```

## Manual Testing Procedures

### 1. Infrastructure Validation

**Check ECS Cluster:**
```bash
aws ecs describe-clusters --clusters serverless-watchtower-dev
```

**Verify Lambda Functions:**
```bash
aws lambda list-functions --query "Functions[?contains(FunctionName, 'serverless-watchtower')]"
```

**Check DynamoDB Table:**
```bash
aws dynamodb describe-table --table-name serverless-watchtower-dev-deployments
```

### 2. End-to-End Testing

**Step 1: Deploy Infrastructure**
```bash
./scripts/deploy.sh dev 123456789012 us-east-1
```

**Step 2: Create ECS Services**
```bash
./scripts/create-ecs-services.sh dev us-east-1
```

**Step 3: Test Webhook**
```bash
./test/test-webhook.sh [webhook-url] [webhook-secret]
```

**Step 4: Monitor Deployment**
```bash
# Check health checker logs
aws logs tail /aws/lambda/serverless-watchtower-dev-healthChecker --follow

# Monitor ECS service
aws ecs describe-services --cluster serverless-watchtower-dev --services spec-cli-service
```

### 3. GitHub Integration Testing

**Setup Repository Webhook:**
1. Go to GitHub repository settings
2. Add webhook with your webhook URL
3. Set content type to `application/json`
4. Add webhook secret
5. Select "push" events

**Test with Real Push:**
1. Make a code change in your OpenCLI service
2. Push to main branch
3. Monitor webhook delivery in GitHub
4. Check deployment status via API

### 4. Failure Scenario Testing

**Test Rollback Functionality:**

1. **Deploy a failing image:**
   ```bash
   # Create a task definition with a non-existent image
   aws ecs register-task-definition --cli-input-json file://test/failing-task-def.json
   ```

2. **Trigger deployment:**
   ```bash
   ./test/test-webhook.sh [webhook-url] [secret]
   ```

3. **Monitor rollback:**
   ```bash
   # Watch rollback logs
   aws logs tail /aws/lambda/serverless-watchtower-dev-rollbackHandler --follow
   ```

## Test Scenarios

### 1. Happy Path
- ✅ Valid webhook triggers deployment
- ✅ ECS service updates successfully
- ✅ Health check passes
- ✅ Deployment marked as completed

### 2. Authentication
- ✅ Valid signature accepted
- ❌ Invalid signature rejected (401)
- ❌ Missing signature rejected (401)

### 3. Repository Mapping
- ✅ Known repository triggers deployment
- ⚠️ Unknown repository ignored gracefully
- ❌ Invalid payload rejected

### 4. Health Check Failure
- ❌ Unhealthy deployment triggers rollback
- ✅ Previous version restored
- ✅ Notifications sent

### 5. Timeout Scenarios
- ⚠️ Health check timeout handled
- ✅ Manual intervention notification sent

## Monitoring During Tests

### CloudWatch Logs
```bash
# Webhook handler logs
aws logs tail /aws/lambda/serverless-watchtower-dev-webhook --follow

# Health checker logs
aws logs tail /aws/lambda/serverless-watchtower-dev-healthChecker --follow

# Rollback handler logs
aws logs tail /aws/lambda/serverless-watchtower-dev-rollbackHandler --follow

# ECS service logs
aws logs tail /ecs/spec-cli-service --follow
```

### DynamoDB Records
```bash
# Query deployment records
aws dynamodb scan --table-name serverless-watchtower-dev-deployments
```

### ECS Service Status
```bash
# Check service health
aws ecs describe-services \
  --cluster serverless-watchtower-dev \
  --services spec-cli-service \
  --query "services[0].{Status:status,Running:runningCount,Desired:desiredCount,Deployments:deployments[0].{Status:status,CreatedAt:createdAt}}"
```

## Performance Testing

### Load Testing Webhook
```bash
# Use wrk or similar tool
wrk -t4 -c10 -d30s -s test/webhook-load-test.lua http://your-webhook-url

# Or with curl in a loop
for i in {1..100}; do
  ./test/test-webhook.sh [webhook-url] [secret] &
done
wait
```

### Concurrent Deployment Testing
```bash
# Trigger multiple deployments simultaneously
for service in spec-cli demand-cli meta-ads-cli; do
  ./test/test-webhook.sh [webhook-url] [secret] $service &
done
wait
```

## Cleanup After Testing

```bash
# Stop all ECS services
aws ecs update-service --cluster serverless-watchtower-dev --service spec-cli-service --desired-count 0

# Remove test data from DynamoDB
aws dynamodb scan --table-name serverless-watchtower-dev-deployments --query "Items[].{serviceId:serviceId,deploymentId:deploymentId}" | jq -r '.[] | "aws dynamodb delete-item --table-name serverless-watchtower-dev-deployments --key '{\"serviceId\":{\"S\":\"\(.serviceId)\"},\"deploymentId\":{\"S\":\"\(.deploymentId)\"}}\""' | bash
```

## Troubleshooting Test Failures

### Common Issues

1. **Webhook 401 Unauthorized**
   - Check webhook secret matches environment variable
   - Verify signature generation algorithm

2. **ECS Service Not Found**
   - Ensure services are created
   - Check cluster name in configuration

3. **Lambda Timeout**
   - Increase timeout in serverless.yml
   - Check for resource contention

4. **DynamoDB Access Denied**
   - Verify IAM permissions
   - Check table exists and is accessible

5. **Health Check Never Completes**
   - Check ECS service has health check endpoint
   - Verify security group allows health check traffic
   - Review task definition health check configuration

### Debug Commands

```bash
# Check Lambda function configuration
aws lambda get-function --function-name serverless-watchtower-dev-webhook

# Verify environment variables
aws lambda get-function-configuration --function-name serverless-watchtower-dev-webhook --query "Environment.Variables"

# Check IAM role permissions
aws iam get-role-policy --role-name serverless-watchtower-dev-lambda-role --policy-name lambda-policy

# Validate VPC configuration
aws ec2 describe-security-groups --group-ids sg-xxxxxxxxx
```