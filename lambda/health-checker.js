const AWS = require('aws-sdk');

const ecs = new AWS.ECS();
const dynamodb = new AWS.DynamoDB.DocumentClient();
const sns = new AWS.SNS();
const lambda = new AWS.Lambda();

const ECS_CLUSTER = process.env.ECS_CLUSTER || 'opencli-cluster';
const DEPLOYMENT_TABLE = process.env.DEPLOYMENT_TABLE || 'opencli-deployments';
const SNS_TOPIC = process.env.SNS_TOPIC;

/**
 * Lambda handler for health checking deployments
 */
exports.handler = async (event) => {
  console.log('Health check event:', JSON.stringify(event, null, 2));

  const {
    serviceName,
    deploymentId,
    imageTag,
    checkStartTime,
    maxAttempts = 10,
    checkInterval = 30000,
    currentAttempt = 1
  } = event;

  try {
    console.log(`Health check attempt ${currentAttempt}/${maxAttempts} for ${serviceName}`);

    // Check ECS deployment status
    const deploymentStatus = await checkECSDeploymentStatus(serviceName, deploymentId);
    console.log(`Deployment status: ${deploymentStatus.status}`);

    // Update deployment record
    await updateDeploymentStatus(serviceName, deploymentId, deploymentStatus);

    if (deploymentStatus.status === 'RUNNING' && deploymentStatus.healthy) {
      // Deployment successful
      await handleSuccessfulDeployment(serviceName, deploymentId, imageTag);
      return {
        statusCode: 200,
        body: JSON.stringify({
          status: 'success',
          message: `Deployment ${deploymentId} completed successfully`
        })
      };
    }

    if (deploymentStatus.status === 'STOPPED' || deploymentStatus.failed) {
      // Deployment failed
      await handleFailedDeployment(serviceName, deploymentId, imageTag, deploymentStatus);
      return {
        statusCode: 200,
        body: JSON.stringify({
          status: 'failed',
          message: `Deployment ${deploymentId} failed, rollback initiated`
        })
      };
    }

    if (currentAttempt >= maxAttempts) {
      // Max attempts reached
      await handleHealthCheckTimeout(serviceName, deploymentId, imageTag);
      return {
        statusCode: 200,
        body: JSON.stringify({
          status: 'timeout',
          message: `Health check timed out for deployment ${deploymentId}`
        })
      };
    }

    // Schedule next health check
    await scheduleNextHealthCheck(event, currentAttempt + 1);

    return {
      statusCode: 200,
      body: JSON.stringify({
        status: 'pending',
        message: `Health check in progress, attempt ${currentAttempt}/${maxAttempts}`
      })
    };

  } catch (error) {
    console.error('Health check error:', error);
    await handleHealthCheckError(serviceName, deploymentId, error);

    return {
      statusCode: 500,
      body: JSON.stringify({
        status: 'error',
        message: error.message
      })
    };
  }
};

/**
 * Check ECS deployment and service health
 */
async function checkECSDeploymentStatus(serviceName, deploymentId) {
  try {
    // Get service information
    const serviceResponse = await ecs.describeServices({
      cluster: ECS_CLUSTER,
      services: [serviceName]
    }).promise();

    if (serviceResponse.services.length === 0) {
      throw new Error(`Service ${serviceName} not found`);
    }

    const service = serviceResponse.services[0];
    const deployment = service.deployments.find(d => d.id === deploymentId);

    if (!deployment) {
      console.warn(`Deployment ${deploymentId} not found, checking latest deployment`);
      const latestDeployment = service.deployments[0];
      return {
        status: latestDeployment.status,
        runningCount: latestDeployment.runningCount,
        desiredCount: latestDeployment.desiredCount,
        healthy: latestDeployment.runningCount === latestDeployment.desiredCount,
        failed: latestDeployment.status === 'STOPPED'
      };
    }

    // Check if tasks are healthy
    const tasksResponse = await ecs.listTasks({
      cluster: ECS_CLUSTER,
      serviceName: serviceName,
      desiredStatus: 'RUNNING'
    }).promise();

    let healthyTasks = 0;
    if (tasksResponse.taskArns.length > 0) {
      const tasksDetail = await ecs.describeTasks({
        cluster: ECS_CLUSTER,
        tasks: tasksResponse.taskArns
      }).promise();

      healthyTasks = tasksDetail.tasks.filter(task =>
        task.lastStatus === 'RUNNING' &&
        task.healthStatus === 'HEALTHY'
      ).length;
    }

    return {
      status: deployment.status,
      runningCount: deployment.runningCount,
      desiredCount: deployment.desiredCount,
      healthyTasks,
      healthy: deployment.runningCount === deployment.desiredCount && healthyTasks > 0,
      failed: deployment.status === 'STOPPED' || deployment.rolloutState === 'FAILED'
    };

  } catch (error) {
    console.error('Error checking ECS deployment status:', error);
    throw error;
  }
}

/**
 * Update deployment status in DynamoDB
 */
async function updateDeploymentStatus(serviceName, deploymentId, statusData) {
  try {
    await dynamodb.update({
      TableName: DEPLOYMENT_TABLE,
      Key: {
        serviceId: serviceName,
        deploymentId: deploymentId
      },
      UpdateExpression: 'SET #status = :status, lastHealthCheck = :timestamp, healthData = :healthData',
      ExpressionAttributeNames: {
        '#status': 'status'
      },
      ExpressionAttributeValues: {
        ':status': statusData.healthy ? 'healthy' : 'pending',
        ':timestamp': new Date().toISOString(),
        ':healthData': statusData
      }
    }).promise();
  } catch (error) {
    console.error('Error updating deployment status:', error);
  }
}

/**
 * Handle successful deployment
 */
async function handleSuccessfulDeployment(serviceName, deploymentId, imageTag) {
  console.log(`Deployment successful: ${serviceName} -> ${imageTag}`);

  // Update final status
  await dynamodb.update({
    TableName: DEPLOYMENT_TABLE,
    Key: {
      serviceId: serviceName,
      deploymentId: deploymentId
    },
    UpdateExpression: 'SET #status = :status, completedAt = :timestamp',
    ExpressionAttributeNames: {
      '#status': 'status'
    },
    ExpressionAttributeValues: {
      ':status': 'completed',
      ':timestamp': new Date().toISOString()
    }
  }).promise();

  // Send success notification
  await sendNotification({
    serviceName,
    status: 'deployment_success',
    deploymentId,
    imageTag,
    message: `✅ Deployment completed successfully for ${serviceName}`
  });
}

/**
 * Handle failed deployment with rollback
 */
async function handleFailedDeployment(serviceName, deploymentId, imageTag, statusData) {
  console.log(`Deployment failed: ${serviceName}, initiating rollback`);

  // Get previous task definition for rollback
  const deploymentRecord = await dynamodb.get({
    TableName: DEPLOYMENT_TABLE,
    Key: {
      serviceId: serviceName,
      deploymentId: deploymentId
    }
  }).promise();

  if (deploymentRecord.Item && deploymentRecord.Item.previousTaskDefinition) {
    // Trigger rollback
    await lambda.invoke({
      FunctionName: process.env.ROLLBACK_FUNCTION || 'serverless-watchtower-rollback',
      InvocationType: 'Event',
      Payload: JSON.stringify({
        serviceName,
        deploymentId,
        previousTaskDefinition: deploymentRecord.Item.previousTaskDefinition,
        failedImageTag: imageTag,
        reason: 'health_check_failed',
        statusData
      })
    }).promise();
  }

  // Update status
  await dynamodb.update({
    TableName: DEPLOYMENT_TABLE,
    Key: {
      serviceId: serviceName,
      deploymentId: deploymentId
    },
    UpdateExpression: 'SET #status = :status, failedAt = :timestamp, failureReason = :reason',
    ExpressionAttributeNames: {
      '#status': 'status'
    },
    ExpressionAttributeValues: {
      ':status': 'failed',
      ':timestamp': new Date().toISOString(),
      ':reason': 'Health check failed'
    }
  }).promise();

  // Send failure notification
  await sendNotification({
    serviceName,
    status: 'deployment_failed',
    deploymentId,
    imageTag,
    message: `❌ Deployment failed for ${serviceName}, rollback initiated`,
    details: statusData
  });
}

/**
 * Handle health check timeout
 */
async function handleHealthCheckTimeout(serviceName, deploymentId, imageTag) {
  console.log(`Health check timeout: ${serviceName}`);

  await dynamodb.update({
    TableName: DEPLOYMENT_TABLE,
    Key: {
      serviceId: serviceName,
      deploymentId: deploymentId
    },
    UpdateExpression: 'SET #status = :status, timedOutAt = :timestamp',
    ExpressionAttributeNames: {
      '#status': 'status'
    },
    ExpressionAttributeValues: {
      ':status': 'timeout',
      ':timestamp': new Date().toISOString()
    }
  }).promise();

  await sendNotification({
    serviceName,
    status: 'deployment_timeout',
    deploymentId,
    imageTag,
    message: `⏰ Health check timeout for ${serviceName}, manual investigation required`
  });
}

/**
 * Schedule next health check
 */
async function scheduleNextHealthCheck(originalEvent, nextAttempt) {
  const nextCheckEvent = {
    ...originalEvent,
    currentAttempt: nextAttempt
  };

  // Use CloudWatch Events or Lambda invoke with delay
  // For simplicity, using direct invoke (in production, use CloudWatch Events)
  setTimeout(async () => {
    await lambda.invoke({
      FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
      InvocationType: 'Event',
      Payload: JSON.stringify(nextCheckEvent)
    }).promise();
  }, originalEvent.checkInterval || 30000);

  console.log(`Next health check scheduled for attempt ${nextAttempt}`);
}

/**
 * Handle health check errors
 */
async function handleHealthCheckError(serviceName, deploymentId, error) {
  console.error('Health check error:', error);

  await sendNotification({
    serviceName,
    status: 'health_check_error',
    deploymentId,
    message: `🚨 Health check error for ${serviceName}: ${error.message}`,
    error: error.stack
  });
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
    source: 'serverless-watchtower-health-checker',
    ...notificationData
  };

  try {
    await sns.publish({
      TopicArn: SNS_TOPIC,
      Message: JSON.stringify(message, null, 2),
      Subject: `OpenCLI Health Check: ${notificationData.serviceName} - ${notificationData.status}`
    }).promise();

    console.log('Notification sent:', message);
  } catch (error) {
    console.error('Failed to send notification:', error);
  }
}