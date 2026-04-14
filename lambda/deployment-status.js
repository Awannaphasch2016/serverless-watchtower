const AWS = require('aws-sdk');

const dynamodb = new AWS.DynamoDB.DocumentClient();

const DEPLOYMENT_TABLE = process.env.DEPLOYMENT_TABLE || 'opencli-deployments';

/**
 * Lambda handler for deployment status API
 */
exports.handler = async (event) => {
  console.log('Deployment status request:', JSON.stringify(event, null, 2));

  const { serviceName } = event.pathParameters || {};

  if (!serviceName) {
    return {
      statusCode: 400,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, OPTIONS'
      },
      body: JSON.stringify({
        error: 'Service name is required'
      })
    };
  }

  try {
    // Get recent deployments for the service
    const deployments = await getServiceDeployments(serviceName);

    // Get current deployment status
    const currentDeployment = deployments[0];

    const response = {
      serviceName,
      currentDeployment: currentDeployment || null,
      recentDeployments: deployments.slice(0, 10), // Last 10 deployments
      summary: {
        totalDeployments: deployments.length,
        successfulDeployments: deployments.filter(d => d.status === 'completed').length,
        failedDeployments: deployments.filter(d => d.status === 'failed').length,
        pendingDeployments: deployments.filter(d => d.status === 'pending' || d.status === 'in_progress').length
      }
    };

    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(response)
    };

  } catch (error) {
    console.error('Error fetching deployment status:', error);

    return {
      statusCode: 500,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, OPTIONS'
      },
      body: JSON.stringify({
        error: 'Internal server error',
        message: error.message
      })
    };
  }
};

/**
 * Get deployment history for a service
 */
async function getServiceDeployments(serviceName) {
  try {
    const params = {
      TableName: DEPLOYMENT_TABLE,
      KeyConditionExpression: 'serviceId = :serviceId',
      ExpressionAttributeValues: {
        ':serviceId': serviceName
      },
      ScanIndexForward: false, // Sort by timestamp descending (newest first)
      Limit: 50 // Limit to recent deployments
    };

    const result = await dynamodb.query(params).promise();
    return result.Items || [];

  } catch (error) {
    console.error('Error querying deployments:', error);
    throw error;
  }
}