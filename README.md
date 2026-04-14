# Serverless Watchtower

A serverless container deployment monitoring system for OpenCLI services using AWS Lambda, ECS Fargate, and supporting services.

## Overview

Serverless Watchtower replaces traditional Watchtower with a cost-effective, serverless architecture that provides:

- **Automated Container Updates**: GitHub webhook triggers container deployments
- **Health Monitoring**: Automated health checks with configurable retry logic
- **Automatic Rollbacks**: Failed deployments trigger rollbacks to previous versions
- **Cost Efficiency**: ~$8-12/month vs ~$156/month for ArgoCD alternatives
- **Scalability**: Serverless functions scale automatically with load
- **Monitoring**: Comprehensive CloudWatch dashboards and alarms

## Architecture

```
GitHub Push → API Gateway → Lambda (Webhook) → ECS Service Update
                                    ↓
                          Lambda (Health Check) ←→ ECS Health Status
                                    ↓
                          Lambda (Rollback) ← Failed Health Check
                                    ↓
                          SNS Notifications → Email/Slack/etc
```

## Components

### Lambda Functions
- **webhook-handler.js**: Processes GitHub webhooks and triggers deployments
- **health-checker.js**: Monitors deployment health and triggers rollbacks
- **rollback-handler.js**: Performs service rollbacks to previous versions
- **deployment-status.js**: API endpoint for deployment status queries

### Infrastructure
- **ECS Fargate**: Serverless container execution
- **DynamoDB**: Deployment tracking and state management
- **SNS**: Notification system for deployment events
- **CloudWatch**: Monitoring, logging, and alerting

## Quick Start

### Prerequisites
- AWS CLI configured with appropriate permissions
- Serverless Framework installed (`npm install -g serverless`)
- Docker images pushed to ECR for your services

### 1. Deploy Infrastructure
```bash
# Deploy ECS cluster and supporting infrastructure
aws cloudformation deploy \
  --template-file cloudformation/ecs-cluster.yml \
  --stack-name serverless-watchtower-infrastructure \
  --parameter-overrides Environment=dev \
  --capabilities CAPABILITY_NAMED_IAM

# Deploy Lambda functions
cd lambda
npm install
serverless deploy --stage dev
```

### 2. Register Task Definitions
```bash
# Update placeholders with your AWS account ID and region
./scripts/deploy-task-definitions.sh 123456789012 us-east-1
```

### 3. Create ECS Services
```bash
# Create services for each OpenCLI tool
aws ecs create-service --cli-input-json file://ecs/service-definitions/spec-cli-service.json
```

### 4. Configure GitHub Webhooks
1. Get the webhook URL from Serverless deployment output
2. Add webhook to your GitHub repositories:
   - Payload URL: `https://your-api-gateway-url/webhook`
   - Content type: `application/json`
   - Secret: Set `WEBHOOK_SECRET` environment variable
   - Events: `push` events to main branch

### 5. Set up Monitoring
```bash
# Deploy CloudWatch alarms
aws cloudformation deploy \
  --template-file monitoring/cloudwatch-alarms.yml \
  --stack-name serverless-watchtower-alarms \
  --parameter-overrides \
    NotificationTopicArn=arn:aws:sns:region:account:topic-name
```

## Configuration

### Service Mapping
Edit `webhook-handler.js` to map repositories to ECS services:

```javascript
const SERVICE_MAP = {
  'spec-cli': 'spec-cli-service',
  'demand-cli': 'demand-cli-service',
  'meta-ads-cli': 'meta-ads-cli-service',
  // Add your services here
};
```

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `ECS_CLUSTER` | ECS cluster name | `opencli-cluster` |
| `DEPLOYMENT_TABLE` | DynamoDB table for tracking | `opencli-deployments` |
| `SNS_TOPIC` | SNS topic for notifications | - |
| `WEBHOOK_SECRET` | GitHub webhook validation secret | - |

### Health Check Configuration
- **Max Attempts**: 10 (configurable in webhook-handler.js)
- **Check Interval**: 30 seconds
- **Timeout**: 5 minutes total

## Monitoring

### CloudWatch Dashboard
Import the dashboard from `monitoring/cloudwatch-dashboard.json` to monitor:
- Lambda function performance and errors
- ECS service health and resource usage
- DynamoDB performance metrics
- SNS notification success/failure rates

### Alarms
The system includes alarms for:
- High Lambda error rates
- ECS service failures
- Resource utilization issues
- DynamoDB throttling
- SNS notification failures

## Cost Breakdown

**Monthly costs (us-east-1, moderate usage):**
- ECS Fargate (3 services): ~$6-8
- Lambda invocations: ~$1-2
- DynamoDB: ~$1
- SNS: ~$0.50
- CloudWatch: ~$1
- **Total: ~$8-12/month**

## Troubleshooting

### Common Issues

1. **Webhook not triggering deployments**
   - Check GitHub webhook delivery logs
   - Verify webhook secret matches environment variable
   - Check Lambda function logs in CloudWatch

2. **Health check timeouts**
   - Verify ECS service has health check endpoint
   - Check security group allows health check traffic
   - Review ECS task logs for startup issues

3. **Rollback failures**
   - Ensure previous task definition exists
   - Check IAM permissions for ECS operations
   - Verify ECS service configuration

### Logs
All components log to CloudWatch:
- Lambda functions: `/aws/lambda/function-name`
- ECS services: `/ecs/service-name`

## Development

### Local Testing
```bash
# Run Serverless offline for local development
cd lambda
npm install
serverless offline --stage dev
```

### Adding New Services
1. Create task definition in `ecs/task-definitions/`
2. Add service mapping in `webhook-handler.js`
3. Create service definition in `ecs/service-definitions/`
4. Deploy task definition and create service

## Security Considerations

- All secrets stored in AWS Secrets Manager
- Webhook signature validation enabled
- VPC network isolation for ECS tasks
- IAM roles follow least privilege principle
- CloudWatch logs encrypted at rest

## Support

For issues and questions:
1. Check CloudWatch logs for error details
2. Review GitHub webhook delivery logs
3. Verify AWS service status
4. Submit issues to the repository

## License

MIT License - see LICENSE file for details