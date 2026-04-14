#!/bin/bash

# Serverless Watchtower Deployment Script
# Usage: ./deploy.sh [environment] [aws-account-id] [aws-region]

set -e

ENVIRONMENT=${1:-"dev"}
AWS_ACCOUNT_ID=${2:-"123456789012"}
AWS_REGION=${3:-"us-east-1"}

echo "🚀 Deploying Serverless Watchtower"
echo "Environment: $ENVIRONMENT"
echo "AWS Account: $AWS_ACCOUNT_ID"
echo "AWS Region: $AWS_REGION"
echo ""

# Validate AWS credentials
echo "📋 Validating AWS credentials..."
aws sts get-caller-identity --region "$AWS_REGION" > /dev/null
echo "✅ AWS credentials validated"

# Deploy infrastructure stack
echo ""
echo "🏗️  Deploying infrastructure stack..."
aws cloudformation deploy \
  --template-file cloudformation/ecs-cluster.yml \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --parameter-overrides \
    Environment="$ENVIRONMENT" \
    ProjectName="serverless-watchtower" \
  --capabilities CAPABILITY_NAMED_IAM \
  --region "$AWS_REGION"

echo "✅ Infrastructure stack deployed"

# Get stack outputs
echo ""
echo "📊 Getting infrastructure outputs..."
CLUSTER_NAME=$(aws cloudformation describe-stacks \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --query "Stacks[0].Outputs[?OutputKey=='ClusterName'].OutputValue" \
  --output text \
  --region "$AWS_REGION")

VPC_ID=$(aws cloudformation describe-stacks \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --query "Stacks[0].Outputs[?OutputKey=='VPCId'].OutputValue" \
  --output text \
  --region "$AWS_REGION")

SUBNETS=$(aws cloudformation describe-stacks \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --query "Stacks[0].Outputs[?OutputKey=='PublicSubnets'].OutputValue" \
  --output text \
  --region "$AWS_REGION")

SECURITY_GROUP=$(aws cloudformation describe-stacks \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --query "Stacks[0].Outputs[?OutputKey=='ECSSecurityGroupId'].OutputValue" \
  --output text \
  --region "$AWS_REGION")

echo "Cluster Name: $CLUSTER_NAME"
echo "VPC ID: $VPC_ID"
echo "Subnets: $SUBNETS"
echo "Security Group: $SECURITY_GROUP"

# Deploy Lambda functions
echo ""
echo "🔧 Deploying Lambda functions..."
cd lambda

# Install dependencies if not present
if [ ! -d "node_modules" ]; then
  echo "Installing Lambda dependencies..."
  npm install
fi

# Deploy with environment-specific configuration
serverless deploy \
  --stage "$ENVIRONMENT" \
  --region "$AWS_REGION" \
  --param "ecsCluster=$CLUSTER_NAME"

cd ..

echo "✅ Lambda functions deployed"

# Get Lambda function outputs
echo ""
echo "📋 Getting deployment URLs..."
WEBHOOK_URL=$(cd lambda && serverless info --stage "$ENVIRONMENT" --region "$AWS_REGION" | grep "POST.*webhook" | awk '{print $3}')
STATUS_URL=$(cd lambda && serverless info --stage "$ENVIRONMENT" --region "$AWS_REGION" | grep "GET.*status" | awk '{print $3}')

echo "Webhook URL: $WEBHOOK_URL"
echo "Status API URL: $STATUS_URL"

# Register task definitions
echo ""
echo "📦 Registering ECS task definitions..."
./scripts/deploy-task-definitions.sh "$AWS_ACCOUNT_ID" "$AWS_REGION"

# Deploy monitoring (optional)
read -p "Deploy CloudWatch monitoring? (y/n): " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
  echo ""
  echo "📊 Deploying monitoring stack..."

  # Get SNS topic ARN from infrastructure stack
  SNS_TOPIC_ARN=$(aws cloudformation describe-stacks \
    --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
    --query "Stacks[0].Outputs[?OutputKey=='NotificationTopicArn'].OutputValue" \
    --output text \
    --region "$AWS_REGION")

  aws cloudformation deploy \
    --template-file monitoring/cloudwatch-alarms.yml \
    --stack-name "serverless-watchtower-alarms-$ENVIRONMENT" \
    --parameter-overrides \
      Environment="$ENVIRONMENT" \
      ProjectName="serverless-watchtower" \
      NotificationTopicArn="$SNS_TOPIC_ARN" \
      WebhookFunctionName="serverless-watchtower-$ENVIRONMENT-webhook" \
      HealthCheckerFunctionName="serverless-watchtower-$ENVIRONMENT-healthChecker" \
      RollbackFunctionName="serverless-watchtower-$ENVIRONMENT-rollbackHandler" \
    --region "$AWS_REGION"

  echo "✅ Monitoring stack deployed"
fi

# Summary
echo ""
echo "🎉 Deployment completed successfully!"
echo ""
echo "Next steps:"
echo "1. Configure GitHub webhooks with URL: $WEBHOOK_URL"
echo "2. Set up webhook secret in environment variables"
echo "3. Create ECS services using the registered task definitions"
echo "4. Test deployment with a push to your repository"
echo ""
echo "Useful commands:"
echo "  - Check deployment status: curl $STATUS_URL/spec-cli"
echo "  - View logs: aws logs tail /aws/lambda/serverless-watchtower-$ENVIRONMENT-webhook --follow"
echo "  - Monitor services: aws ecs describe-services --cluster $CLUSTER_NAME --services spec-cli-service"
echo ""

# Save configuration
cat > ".env.$ENVIRONMENT" << EOF
# Serverless Watchtower Configuration - $ENVIRONMENT
AWS_ACCOUNT_ID=$AWS_ACCOUNT_ID
AWS_REGION=$AWS_REGION
ENVIRONMENT=$ENVIRONMENT
ECS_CLUSTER=$CLUSTER_NAME
VPC_ID=$VPC_ID
SUBNETS=$SUBNETS
SECURITY_GROUP=$SECURITY_GROUP
WEBHOOK_URL=$WEBHOOK_URL
STATUS_URL=$STATUS_URL
EOF

echo "Configuration saved to .env.$ENVIRONMENT"