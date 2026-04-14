const AWS = require('aws-sdk');

const ecs = new AWS.ECS();
const dynamodb = new AWS.DynamoDB.DocumentClient();
const sns = new AWS.SNS();

const ECS_CLUSTER = process.env.ECS_CLUSTER || 'opencli-cluster';
const DEPLOYMENT_TABLE = process.env.DEPLOYMENT_TABLE || 'opencli-deployments';
const SNS_TOPIC = process.env.SNS_TOPIC;

/**
 * Lambda handler for rolling back failed deployments
 */
exports.handler = async (event) => {
  console.log('Rollback event:', JSON.stringify(event, null, 2));

  const {
    serviceName,
    deploymentId,
    previousTaskDefinition,
    failedImageTag,
    reason,
    statusData
  } = event;

  try {
    console.log(`Starting rollback for ${serviceName} from ${failedImageTag} to ${previousTaskDefinition}`);

    // Perform the rollback
    const rollbackResult = await performRollback(serviceName, previousTaskDefinition);

    // Record rollback in DynamoDB
    await recordRollback(serviceName, deploymentId, rollbackResult, reason);

    // Send rollback notification
    await sendNotification({
      serviceName,
      status: 'rollback_completed',
      originalDeploymentId: deploymentId,
      rollbackDeploymentId: rollbackResult.deploymentId,
      previousTaskDefinition,
      failedImageTag,
      reason,
      message: `🔄 Rollback completed for ${serviceName}`
    });

    console.log(`Rollback completed for ${serviceName}`);

    return {
      statusCode: 200,
      body: JSON.stringify({
        status: 'rollback_completed',
        serviceName,
        originalDeploymentId: deploymentId,
        rollbackDeploymentId: rollbackResult.deploymentId,
        previousTaskDefinition
      })
    };

  } catch (error) {
    console.error('Rollback error:', error);

    // Record rollback failure
    await recordRollbackFailure(serviceName, deploymentId, error);

    // Send rollback failure notification
    await sendNotification({
      serviceName,
      status: 'rollback_failed',
      originalDeploymentId: deploymentId,
      error: error.message,
      message: `🚨 Rollback failed for ${serviceName}: ${error.message}`
    });

    return {
      statusCode: 500,
      body: JSON.stringify({
        status: 'rollback_failed',
        error: error.message,
        serviceName,
        deploymentId
      })
    };
  }
};

/**
 * Perform ECS service rollback
 */
async function performRollback(serviceName, previousTaskDefinition) {
  try {
    console.log(`Rolling back ${serviceName} to task definition: ${previousTaskDefinition}`);

    // Update ECS service with previous task definition
    const updateResult = await ecs.updateService({
      cluster: ECS_CLUSTER,
      service: serviceName,
      taskDefinition: previousTaskDefinition,
      deploymentConfiguration: {
        maximumPercent: 200,
        minimumHealthyPercent: 50, // Allow faster rollback
        deploymentCircuitBreaker: {
          enable: true,
          rollback: false // Disable auto-rollback on rollback
        }
      },
      forceNewDeployment: true // Force new deployment even if task def is same
    }).promise();

    const rollbackDeploymentId = updateResult.service.deployments[0].id;

    console.log(`Rollback deployment initiated: ${rollbackDeploymentId}`);

    // Wait briefly for deployment to start
    await waitForDeploymentStart(serviceName, rollbackDeploymentId);

    return {
      deploymentId: rollbackDeploymentId,
      taskDefinition: previousTaskDefinition,
      timestamp: new Date().toISOString()
    };

  } catch (error) {
    console.error('Failed to perform rollback:', error);
    throw error;
  }
}

/**
 * Wait for deployment to start
 */
async function waitForDeploymentStart(serviceName, deploymentId, maxWaitTime = 60000) {
  const startTime = Date.now();
  const checkInterval = 5000; // 5 seconds

  while (Date.now() - startTime < maxWaitTime) {
    try {
      const serviceResponse = await ecs.describeServices({
        cluster: ECS_CLUSTER,
        services: [serviceName]
      }).promise();

      const service = serviceResponse.services[0];
      const deployment = service.deployments.find(d => d.id === deploymentId);

      if (deployment && deployment.status === 'RUNNING') {
        console.log(`Rollback deployment ${deploymentId} is running`);
        return true;
      }

      await sleep(checkInterval);
    } catch (error) {
      console.warn('Error checking deployment status:', error);
    }
  }

  throw new Error(`Rollback deployment ${deploymentId} failed to start within ${maxWaitTime}ms`);
}

/**
 * Record successful rollback in DynamoDB
 */
async function recordRollback(serviceName, originalDeploymentId, rollbackResult, reason) {
  const rollbackRecord = {
    serviceId: serviceName,
    deploymentId: `${originalDeploymentId}-rollback-${Date.now()}`,
    originalDeploymentId,
    rollbackDeploymentId: rollbackResult.deploymentId,
    taskDefinition: rollbackResult.taskDefinition,
    status: 'rollback_completed',
    timestamp: rollbackResult.timestamp,
    reason,
    type: 'rollback'
  };

  try {
    await dynamodb.put({
      TableName: DEPLOYMENT_TABLE,
      Item: rollbackRecord
    }).promise();

    // Update original deployment record
    await dynamodb.update({
      TableName: DEPLOYMENT_TABLE,
      Key: {
        serviceId: serviceName,
        deploymentId: originalDeploymentId
      },
      UpdateExpression: 'SET rolledBack = :rolled, rollbackDeploymentId = :rbId, rollbackTimestamp = :rbTime',
      ExpressionAttributeValues: {
        ':rolled': true,
        ':rbId': rollbackResult.deploymentId,
        ':rbTime': rollbackResult.timestamp
      }
    }).promise();

    console.log('Rollback recorded successfully');
  } catch (error) {
    console.error('Error recording rollback:', error);
    // Don't fail the rollback if recording fails
  }
}

/**
 * Record rollback failure
 */
async function recordRollbackFailure(serviceName, deploymentId, error) {
  try {
    await dynamodb.update({
      TableName: DEPLOYMENT_TABLE,
      Key: {
        serviceId: serviceName,
        deploymentId: deploymentId
      },
      UpdateExpression: 'SET rollbackFailed = :failed, rollbackError = :error, rollbackFailedAt = :timestamp',
      ExpressionAttributeValues: {
        ':failed': true,
        ':error': error.message,
        ':timestamp': new Date().toISOString()
      }
    }).promise();

    console.log('Rollback failure recorded');
  } catch (recordError) {
    console.error('Error recording rollback failure:', recordError);
  }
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
    source: 'serverless-watchtower-rollback',
    ...notificationData
  };

  try {
    await sns.publish({
      TopicArn: SNS_TOPIC,
      Message: JSON.stringify(message, null, 2),
      Subject: `OpenCLI Rollback: ${notificationData.serviceName} - ${notificationData.status}`
    }).promise();

    console.log('Notification sent:', message);
  } catch (error) {
    console.error('Failed to send notification:', error);
  }
}

/**
 * Utility sleep function
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}