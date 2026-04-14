#!/bin/bash

# Deploy ECS Task Definitions Script
# Usage: ./deploy-task-definitions.sh [aws-account-id] [aws-region]

set -e

AWS_ACCOUNT_ID=${1:-"123456789012"}
AWS_REGION=${2:-"us-east-1"}

echo "Deploying ECS Task Definitions..."
echo "AWS Account ID: $AWS_ACCOUNT_ID"
echo "AWS Region: $AWS_REGION"

# Function to deploy a task definition
deploy_task_definition() {
  local task_def_file=$1
  local service_name=$2

  echo "Deploying task definition for $service_name..."

  # Replace placeholders in task definition
  sed -e "s/{AWS_ACCOUNT_ID}/$AWS_ACCOUNT_ID/g" \
      -e "s/{AWS_REGION}/$AWS_REGION/g" \
      "$task_def_file" > "/tmp/${service_name}-task-def.json"

  # Register task definition
  aws ecs register-task-definition \
    --cli-input-json "file:///tmp/${service_name}-task-def.json" \
    --region "$AWS_REGION"

  echo "✅ Task definition registered for $service_name"

  # Clean up temporary file
  rm "/tmp/${service_name}-task-def.json"
}

# Deploy all task definitions
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TASK_DEF_DIR="$SCRIPT_DIR/../ecs/task-definitions"

deploy_task_definition "$TASK_DEF_DIR/spec-cli-task-definition.json" "spec-cli"
deploy_task_definition "$TASK_DEF_DIR/demand-cli-task-definition.json" "demand-cli"
deploy_task_definition "$TASK_DEF_DIR/blog-cli-task-definition.json" "blog-cli"
deploy_task_definition "$TASK_DEF_DIR/meta-ads-cli-task-definition.json" "meta-ads-cli"
deploy_task_definition "$TASK_DEF_DIR/cli-toolkit-task-definition.json" "cli-toolkit"
deploy_task_definition "$TASK_DEF_DIR/skills-toolkit-task-definition.json" "skills-toolkit"

echo ""
echo "🎉 All task definitions deployed successfully!"
echo ""
echo "Next steps:"
echo "1. Create ECS services using the registered task definitions"
echo "2. Deploy the Serverless Watchtower Lambda functions"
echo "3. Configure GitHub webhooks to point to the webhook URL"