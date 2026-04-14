# Contributing to Serverless Watchtower

Thank you for your interest in contributing to Serverless Watchtower! This document provides guidelines for contributing to the project.

## 🚀 Getting Started

### Prerequisites
- Node.js 18+ and npm
- AWS CLI configured with appropriate permissions
- Serverless Framework (`npm install -g serverless`)
- Docker for container builds

### Development Setup
1. Fork and clone the repository
2. Install dependencies: `cd lambda && npm install`
3. Copy environment template: `cp .env.example .env`
4. Configure AWS credentials and environment variables

## 🏗️ Project Structure

```
serverless-watchtower/
├── lambda/               # Lambda function code
├── cloudformation/       # Infrastructure as Code
├── ecs/                 # ECS task and service definitions
├── scripts/             # Deployment and management scripts
├── monitoring/          # CloudWatch dashboards and alarms
├── test/               # Testing utilities and procedures
└── docs/               # Additional documentation
```

## 🔄 Development Workflow

### Making Changes
1. Create a feature branch: `git checkout -b feature/your-feature-name`
2. Make your changes
3. Test locally using the test scripts
4. Commit with clear, descriptive messages
5. Push and create a pull request

### Testing
- Run webhook tests: `./test/test-webhook.sh`
- Validate CloudFormation templates: `aws cloudformation validate-template --template-body file://cloudformation/ecs-cluster.yml`
- Test deployment scripts in development environment

### Code Standards
- Follow existing JavaScript style and patterns
- Use meaningful variable and function names
- Add comments for complex logic
- Ensure error handling is comprehensive

## 📋 Pull Request Process

1. **Describe your changes**: Provide clear description of what you've changed and why
2. **Test thoroughly**: Ensure all existing functionality continues to work
3. **Update documentation**: Update README.md and relevant docs if needed
4. **Small, focused PRs**: Keep changes focused on a single feature or fix
5. **Review feedback**: Address all feedback from maintainers

## 🐛 Bug Reports

When reporting bugs, please include:
- Clear description of the issue
- Steps to reproduce
- Expected vs actual behavior
- Environment details (AWS region, Node.js version, etc.)
- Relevant logs and error messages

## 💡 Feature Requests

For feature requests:
- Explain the use case and benefits
- Describe the proposed solution
- Consider backwards compatibility
- Discuss potential implementation approaches

## 🔧 Adding New CLI Services

To add support for a new CLI service:

1. **Update Service Mapping**: Add entry to `SERVICE_MAP` in `lambda/webhook-handler.js`
2. **Create Task Definition**: Add new file in `ecs/task-definitions/`
3. **Create Service Definition**: Add new file in `ecs/service-definitions/`
4. **Update Scripts**: Add service to deployment and creation scripts
5. **Add Monitoring**: Include in CloudWatch dashboards and alarms
6. **Test Integration**: Verify webhook, deployment, and rollback functionality

## 📊 Performance Considerations

- Keep Lambda functions lightweight and fast
- Monitor CloudWatch costs with new features
- Consider ECS resource usage for new services
- Test with realistic deployment volumes

## 🔒 Security Guidelines

- Never commit secrets or credentials
- Use AWS Secrets Manager for sensitive data
- Follow least-privilege principles for IAM roles
- Validate all webhook inputs
- Implement proper error handling without information leakage

## 🏷️ Versioning

- Follow semantic versioning (SemVer)
- Tag releases appropriately
- Update version in package.json
- Document breaking changes clearly

## 📞 Getting Help

- Check existing issues for similar problems
- Review documentation and README
- Test with the provided test scripts
- Ask questions in new issues with "question" label

## 🙏 Recognition

Contributors will be acknowledged in:
- README.md contributors section
- Release notes for significant contributions
- GitHub contributor graphs

Thank you for helping improve Serverless Watchtower! 🎉