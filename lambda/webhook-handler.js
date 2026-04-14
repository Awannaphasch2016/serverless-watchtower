const AWS = require('aws-sdk');
const crypto = require('crypto');

const ecs = new AWS.ECS();
const dynamodb = new AWS.DynamoDB.DocumentClient();
const sns = new AWS.SNS();
const lambda = new AWS.Lambda();

// Configuration
const ECS_CLUSTER = process.env.ECS_CLUSTER || 'opencli-cluster';
const DEPLOYMENT_TABLE = process.env.DEPLOYMENT_TABLE || 'opencli-deployments';
const SNS_TOPIC = process.env.SNS_TOPIC;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

// Service mapping: repo name -> ECS service name
const SERVICE_MAP = {
  'spec-cli': 'spec-cli-service',
  'demand-cli': 'demand-cli-service',
  'supply-cli': 'supply-cli-service',
  'meta-ads-cli': 'meta-ads-cli-service',
  'evaluate-cli': 'evaluate-cli-service',
  'blog-cli': 'blog-cli-service',
  'optimize-prompt-cli': 'optimize-prompt-cli-service',
  'webgen-cli': 'webgen-cli-service',
  'video-gen-cli': 'video-gen-cli-service',
  'skills-cli': 'skills-cli-service',
  'cli-toolkit': 'cli-toolkit-service',
  'skills-toolkit': 'skills-toolkit-service'
};

/**
 * Main Lambda handler for GitHub webhook events
 */
exports.handler = async (event) => {
  console.log('Webhook event received:', JSON.stringify(event, null, 2));

  try {
    // Validate webhook signature
    if (!validateWebhookSignature(event)) {
      return {
        statusCode: 401,
        body: JSON.stringify({ error: 'Invalid webhook signature' })
      };
    }

    // Parse GitHub webhook payload
    const payload = JSON.parse(event.body);

    // Only process push events to main/master branch
    if (!shouldProcessPush(payload)) {
      console.log('Skipping non-deployment push event');
      return {
        statusCode: 200,
        body: JSON.stringify({ message: 'Event ignored' })
      };
    }

    const { repository, head_commit, after } = payload;
    const repoName = repository.name;
    const commitSha = head_commit.id;
    const shortSha = commitSha.substring(0, 7);

    // Check if this repository is mapped to an ECS service
    const serviceName = SERVICE_MAP[repoName];
    if (!serviceName) {
      console.log(`No service mapping found for repository: ${repoName}`);
      return {
        statusCode: 200,
        body: JSON.stringify({ message: 'Repository not managed' })
      };
    }

    console.log(`Processing deployment: ${repoName} -> ${serviceName}, SHA: ${shortSha}`);

    // Store deployment info in DynamoDB
    await storeDeploymentInfo(serviceName, commitSha, shortSha, head_commit);

    // Update ECS service
    const deploymentResult = await updateECSService(serviceName, shortSha, repoName);

    // Schedule health check
    await scheduleHealthCheck(serviceName, deploymentResult.deploymentId, shortSha);

    // Send deployment started notification
    await sendNotification({
      serviceName,
      status: 'deployment_started',
      commitSha: shortSha,
      message: `Deployment started for ${serviceName}`,
      details: {
        repository: repoName,
        commit: head_commit.message,
        author: head_commit.author.name
      }
    });

    return {
      statusCode: 200,
      body: JSON.stringify({
        message: 'Deployment triggered successfully',
        service: serviceName,
        commitSha: shortSha,
        deploymentId: deploymentResult.deploymentId
      })
    };

  } catch (error) {
    console.error('Webhook processing error:', error);

    await sendNotification({
      status: 'error',
      message: `Webhook processing failed: ${error.message}`,
      error: error.stack
    });

    return {
      statusCode: 500,
      body: JSON.stringify({
        error: 'Internal server error',
        message: error.message
      })
    };
  }
};

/**
 * Validate GitHub webhook signature
 */
function validateWebhookSignature(event) {
  if (!WEBHOOK_SECRET) {
    console.warn('WEBHOOK_SECRET not configured, skipping signature validation');
    return true;
  }

  const signature = event.headers['x-hub-signature-256'];
  if (!signature) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(event.body)
    .digest('hex');

  return signature === `sha256=${expectedSignature}`;
}

/**
 * Check if push event should trigger deployment
 */
function shouldProcessPush(payload) {
  if (payload.action && payload.action === 'opened') {
    return false; // PR opened, not a push
  }

  const ref = payload.ref;
  const defaultBranch = payload.repository.default_branch;

  // Process pushes to main/master branch
  return ref === `refs/heads/${defaultBranch}` ||
         ref === 'refs/heads/main' ||
         ref === 'refs/heads/master';
}

/**
 * Store deployment information in DynamoDB
 */
async function storeDeploymentInfo(serviceName, commitSha, shortSha, headCommit) {
  const deploymentRecord = {
    serviceId: serviceName,
    deploymentId: `${serviceName}-${shortSha}-${Date.now()}`,
    commitSha,
    shortSha,
    status: 'in_progress',
    timestamp: new Date().toISOString(),
    commitMessage: headCommit.message,
    commitAuthor: headCommit.author.name,
    commitUrl: headCommit.url
  };

  await dynamodb.put({
    TableName: DEPLOYMENT_TABLE,
    Item: deploymentRecord
  }).promise();

  console.log('Deployment record stored:', deploymentRecord.deploymentId);
  return deploymentRecord;
}

/**
 * Update ECS service with new image
 */
async function updateECSService(serviceName, imageTag, repoName) {
  try {
    // Get current service to retrieve previous task definition
    const currentService = await ecs.describeServices({
      cluster: ECS_CLUSTER,
      services: [serviceName]
    }).promise();

    if (currentService.services.length === 0) {
      throw new Error(`Service ${serviceName} not found in cluster ${ECS_CLUSTER}`);
    }

    const previousTaskDef = currentService.services[0].taskDefinition;

    // Update service with new task definition
    // Note: The task definition should be created separately with the new image tag
    const newTaskDefArn = `${serviceName}:${imageTag}`;

    const updateResult = await ecs.updateService({
      cluster: ECS_CLUSTER,
      service: serviceName,
      taskDefinition: newTaskDefArn,
      deploymentConfiguration: {
        maximumPercent: 200,
        minimumHealthyPercent: 100,
        deploymentCircuitBreaker: {
          enable: true,
          rollback: true
        }
      }
    }).promise();

    const deploymentId = updateResult.service.deployments[0].id;

    console.log(`ECS service updated: ${serviceName}, deployment: ${deploymentId}`);

    // Store previous task definition for potential rollback
    await dynamodb.update({
      TableName: DEPLOYMENT_TABLE,
      Key: {
        serviceId: serviceName,
        deploymentId: `${serviceName}-${imageTag}-${Date.now()}`
      },
      UpdateExpression: 'SET previousTaskDefinition = :prev, ecsDeploymentId = :depId',
      ExpressionAttributeValues: {
        ':prev': previousTaskDef,
        ':depId': deploymentId
      }
    }).promise();

    return {
      deploymentId,
      taskDefinition: newTaskDefArn,
      previousTaskDefinition: previousTaskDef
    };

  } catch (error) {
    console.error(`Failed to update ECS service ${serviceName}:`, error);
    throw error;
  }
}

/**
 * Schedule health check Lambda function
 */
async function scheduleHealthCheck(serviceName, deploymentId, imageTag) {
  const healthCheckPayload = {
    serviceName,
    deploymentId,
    imageTag,
    checkStartTime: Date.now(),
    maxAttempts: 10,
    checkInterval: 30000 // 30 seconds
  };

  // Invoke health checker Lambda asynchronously
  await lambda.invoke({
    FunctionName: process.env.HEALTH_CHECKER_FUNCTION || 'serverless-watchtower-health-checker',
    InvocationType: 'Event',
    Payload: JSON.stringify(healthCheckPayload)
  }).promise();

  console.log(`Health check scheduled for ${serviceName}, deployment: ${deploymentId}`);
}

/**
 * Send notifications via SNS
 */
async function sendNotification(notificationData) {
  if (!SNS_TOPIC) {
    console.log('SNS_TOPIC not configured, skipping notification');
    return;
  }

  const message = {
    timestamp: new Date().toISOString(),
    source: 'serverless-watchtower',
    ...notificationData
  };

  try {
    await sns.publish({
      TopicArn: SNS_TOPIC,
      Message: JSON.stringify(message, null, 2),
      Subject: `OpenCLI Deployment: ${notificationData.serviceName || 'System'} - ${notificationData.status}`
    }).promise();

    console.log('Notification sent:', message);
  } catch (error) {
    console.error('Failed to send notification:', error);
  }
}