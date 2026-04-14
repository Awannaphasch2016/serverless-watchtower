#!/bin/bash

# Create ECS Services Script
# Usage: ./create-ecs-services.sh [environment] [aws-region]

set -e

ENVIRONMENT=${1:-"dev"}
AWS_REGION=${2:-"us-east-1"}

echo "🚀 Creating ECS Services"
echo "Environment: $ENVIRONMENT"
echo "AWS Region: $AWS_REGION"
echo ""

# Get infrastructure stack outputs
echo "📋 Getting infrastructure configuration..."
CLUSTER_NAME=$(aws cloudformation describe-stacks \
  --stack-name "serverless-watchtower-infrastructure-$ENVIRONMENT" \
  --query "Stacks[0].Outputs[?OutputKey=='ClusterName'].OutputValue" \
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
echo "Subnets: $SUBNETS"
echo "Security Group: $SECURITY_GROUP"

# Split subnets into array
IFS=',' read -ra SUBNET_ARRAY <<< "$SUBNETS"

# Function to create ECS service
create_ecs_service() {
  local service_name=$1
  local task_family=$2

  echo ""
  echo "Creating service: $service_name"

  # Check if service already exists
  if aws ecs describe-services \
    --cluster "$CLUSTER_NAME" \
    --services "$service_name" \
    --region "$AWS_REGION" \
    --query "services[?serviceName=='$service_name']" \
    --output text | grep -q "$service_name"; then
    echo "⚠️  Service $service_name already exists, skipping..."
    return 0
  fi

  # Create service
  aws ecs create-service \
    --cluster "$CLUSTER_NAME" \
    --service-name "$service_name" \
    --task-definition "$task_family" \
    --desired-count 1 \
    --launch-type FARGATE \
    --network-configuration "awsvpcConfiguration={
      subnets=[${SUBNET_ARRAY[0]},${SUBNET_ARRAY[1]}],
      securityGroups=[$SECURITY_GROUP],
      assignPublicIp=ENABLED
    }" \
    --deployment-configuration "maximumPercent=200,minimumHealthyPercent=100,deploymentCircuitBreaker={enable=true,rollback=true}" \
    --enable-execute-command \
    --tags "key=Environment,value=$ENVIRONMENT" "key=ManagedBy,value=serverless-watchtower" \
    --region "$AWS_REGION" > /dev/null

  echo "✅ Service $service_name created successfully"
}

# Create services for each OpenCLI tool
echo ""
echo "🔧 Creating OpenCLI services..."

create_ecs_service "spec-cli-service" "spec-cli-service"
create_ecs_service "demand-cli-service" "demand-cli-service"
create_ecs_service "supply-cli-service" "supply-cli-service"
create_ecs_service "meta-ads-cli-service" "meta-ads-cli-service"
create_ecs_service "evaluate-cli-service" "evaluate-cli-service"
create_ecs_service "blog-cli-service" "blog-cli-service"
create_ecs_service "optimize-prompt-cli-service" "optimize-prompt-cli-service"
create_ecs_service "webgen-cli-service" "webgen-cli-service"
create_ecs_service "video-gen-cli-service" "video-gen-cli-service"
create_ecs_service "skills-cli-service" "skills-cli-service"
create_ecs_service "cli-toolkit-service" "cli-toolkit-service"
create_ecs_service "skills-toolkit-service" "skills-toolkit-service"

# Wait for services to reach steady state
echo ""
echo "⏳ Waiting for services to stabilize..."

SERVICE_NAMES=(
  "spec-cli-service"
  "demand-cli-service"
  "supply-cli-service"
  "meta-ads-cli-service"
  "evaluate-cli-service"
  "blog-cli-service"
  "optimize-prompt-cli-service"
  "webgen-cli-service"
  "video-gen-cli-service"
  "skills-cli-service"
  "cli-toolkit-service"
  "skills-toolkit-service"
)

for service in "${SERVICE_NAMES[@]}"; do
  echo "Waiting for $service to reach steady state..."

  # Wait for service to be stable (timeout after 10 minutes)
  timeout 600 aws ecs wait services-stable \
    --cluster "$CLUSTER_NAME" \
    --services "$service" \
    --region "$AWS_REGION" || {
    echo "⚠️  Timeout waiting for $service to stabilize. Check service manually."
    continue
  }

  echo "✅ $service is stable"
done

# Check service status
echo ""
echo "📊 Service Status Summary:"
echo ""

for service in "${SERVICE_NAMES[@]}"; do
  status=$(aws ecs describe-services \
    --cluster "$CLUSTER_NAME" \
    --services "$service" \
    --region "$AWS_REGION" \
    --query "services[0].{Status:status,Running:runningCount,Desired:desiredCount}" \
    --output table)

  echo "$service:"
  echo "$status"
  echo ""
done

echo "🎉 ECS Services created successfully!"
echo ""
echo "Next steps:"
echo "1. Verify all services are running properly"
echo "2. Check service logs for any startup issues"
echo "3. Test webhook deployments"
echo ""
echo "Useful commands:"
echo "  - List services: aws ecs list-services --cluster $CLUSTER_NAME"
echo "  - Service details: aws ecs describe-services --cluster $CLUSTER_NAME --services SERVICE_NAME"
echo "  - Service logs: aws logs tail /ecs/SERVICE_NAME --follow"