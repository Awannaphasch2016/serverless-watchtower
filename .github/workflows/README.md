# GitHub Actions Workflows for OpenCLI Services

This directory contains GitHub Actions workflow templates for integrating OpenCLI services with Serverless Watchtower.

## Setup Instructions

### 1. Copy Workflow to Your OpenCLI Service Repository

Copy the `deploy-image.yml` file to your OpenCLI service repository at `.github/workflows/deploy-image.yml`.

### 2. Configure Repository Secrets

Add the following secrets to your GitHub repository (Settings > Secrets and variables > Actions):

#### Required Secrets:
- **AWS_ACCESS_KEY_ID**: AWS access key for ECR push permissions
- **AWS_SECRET_ACCESS_KEY**: AWS secret key for ECR push permissions
- **AWS_ACCOUNT_ID**: Your 12-digit AWS account ID
- **WEBHOOK_SECRET**: Secret for validating webhook signatures (same as in Lambda environment)
- **WEBHOOK_URL**: The webhook endpoint URL from your Serverless deployment

#### AWS IAM Permissions:

Create an IAM user for GitHub Actions with the following policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "ecr:GetAuthorizationToken",
        "ecr:BatchCheckLayerAvailability",
        "ecr:GetDownloadUrlForLayer",
        "ecr:BatchGetImage",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecs:DescribeTaskDefinition",
        "ecs:RegisterTaskDefinition"
      ],
      "Resource": "*"
    }
  ]
}
```

### 3. Repository Setup

Each OpenCLI service repository should have:

1. **Dockerfile**: For building the container image
2. **GitHub workflow**: The copied `deploy-image.yml`
3. **Repository secrets**: Configured as above

### 4. Webhook URL Configuration

Your webhook URL will be in this format:
```
https://[api-gateway-id].execute-api.[region].amazonaws.com/webhook
```

Get it from your Serverless deployment output:
```bash
cd lambda
serverless info --stage dev
```

## Workflow Features

### Automatic Triggering
- Triggers on pushes to main/master branch
- Ignores documentation and config changes
- Builds and pushes container images to ECR

### Container Image Management
- Tags images with both `latest` and short commit SHA
- Pushes to your ECR repository
- Updates ECS task definition with new image

### Integration with Serverless Watchtower
- Sends webhook payload to trigger deployment
- Monitors deployment status
- Provides deployment feedback

### Security
- Uses webhook signatures for validation
- Leverages AWS IAM for secure access
- Stores sensitive data in GitHub Secrets

## Example Repository Structure

```
your-opencli-service/
├── .github/
│   └── workflows/
│       └── deploy-image.yml
├── src/
├── Dockerfile
├── package.json
└── README.md
```

## Testing

1. **Push to main branch**: Should trigger the workflow
2. **Check Actions tab**: Monitor workflow execution
3. **Verify ECR**: Confirm image was pushed
4. **Check ECS**: Verify service deployment
5. **Monitor logs**: Watch CloudWatch logs for deployment status

## Troubleshooting

### Common Issues:

1. **ECR permissions**: Verify IAM policy includes ECR actions
2. **Webhook signature**: Ensure `WEBHOOK_SECRET` matches Lambda environment
3. **Task definition**: Check that service name matches repository name
4. **Network**: Verify webhook URL is accessible from GitHub

### Debug Steps:

1. **Check workflow logs**: GitHub Actions > Your workflow > Logs
2. **Verify ECR push**: AWS Console > ECR > Your repository
3. **Check webhook delivery**: GitHub > Settings > Webhooks > Recent Deliveries
4. **Monitor Lambda logs**: CloudWatch > /aws/lambda/serverless-watchtower-dev-webhook

## Customization

### Service Name Mapping
If your repository name differs from your service name, update the webhook handler mapping:

```javascript
// In webhook-handler.js
const SERVICE_MAP = {
  'your-repo-name': 'your-service-name',
  // ...
};
```

### Build Configuration
Customize the Docker build process by modifying the workflow:
- Change build context
- Add build arguments
- Use different tagging strategies
- Add testing steps

### Notification Integration
Add notification steps to inform teams of deployment status:
- Slack notifications
- Email alerts
- Discord webhooks

## Support

For issues with the workflow:
1. Check GitHub Actions logs
2. Verify repository secrets
3. Test webhook endpoint manually
4. Review CloudWatch logs for Lambda functions