/**
 * WhatsApp Webhook Handler
 * Handles webhook verification and incoming messages
 */

const config = require('../config');
const logger = require('../utils/logger');
const { normalizeMessage, isStatusUpdate } = require('./normalizer');
const orchestrator = require('../logic/orchestrator');

/**
 * Handle webhook verification (GET request)
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 */
function handleVerification(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  logger.info('🔍 Webhook verification request received', { 
    mode, 
    hasToken: !!token,
    hasChallenge: !!challenge,
    url: req.url,
    headers: {
      'user-agent': req.headers['user-agent'],
      'host': req.headers['host']
    }
  });

  // If it's a WhatsApp verification request
  if (mode === 'subscribe' && token && challenge) {
    if (token === config.whatsapp.verifyToken) {
      logger.info('✅ Webhook verified successfully - returning challenge');
      return res.status(200).send(challenge);
    } else {
      logger.warn('❌ Webhook verification failed - token mismatch', {
        receivedToken: token?.substring(0, 5) + '...',
        expectedToken: config.whatsapp.verifyToken?.substring(0, 5) + '...'
      });
      return res.sendStatus(403);
    }
  }

  // If it's just a GET request without verification params (testing accessibility)
  if (!mode && !token && !challenge) {
    logger.info('ℹ️ GET request to webhook endpoint (not a verification request)');
    return res.json({
      status: 'webhook endpoint is accessible',
      message: 'This endpoint handles WhatsApp webhooks',
      methods: ['GET (verification)', 'POST (messages)'],
      timestamp: new Date().toISOString(),
      note: 'Configure this URL in WhatsApp Cloud API webhook settings'
    });
  }

  logger.warn('⚠️ Webhook verification failed - missing required parameters');
  return res.sendStatus(403);
}

/**
 * Handle incoming webhook events (POST request)
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 */
async function handleIncoming(req, res) {
  try {
    const body = req.body;

    // Log incoming webhook with full details
    logger.info('📥 Incoming webhook received', { 
      object: body.object,
      hasEntry: !!body.entry,
      entryCount: body.entry?.length || 0,
      fullBody: JSON.stringify(body, null, 2)
    });

    // Verify it's a WhatsApp webhook
    if (body.object !== 'whatsapp_business_account') {
      logger.warn('⚠️ Not a WhatsApp webhook', { object: body.object });
      return res.sendStatus(404);
    }

    // Acknowledge receipt immediately (WhatsApp expects quick response)
    res.sendStatus(200);
    logger.info('✅ Webhook acknowledged with 200 OK');

    // Check if it's just a status update
    if (isStatusUpdate(body)) {
      logger.info('ℹ️ Status update received, ignoring', {
        statuses: body.entry?.[0]?.changes?.[0]?.value?.statuses
      });
      return;
    }

    // Extract entry and changes for detailed logging
    const entry = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    
    logger.info('📋 Webhook structure', {
      hasEntry: !!entry,
      hasChanges: !!changes,
      hasValue: !!value,
      hasMessages: !!value?.messages,
      messageCount: value?.messages?.length || 0,
      hasContacts: !!value?.contacts
    });

    // Normalize the message
    const normalizedMessage = normalizeMessage(body);
    
    if (!normalizedMessage) {
      logger.warn('⚠️ Could not normalize message - no message found in webhook payload', {
        webhookStructure: {
          hasEntry: !!entry,
          hasChanges: !!changes,
          hasValue: !!value,
          hasMessages: !!value?.messages,
          messageTypes: value?.messages?.map(m => m.type) || []
        }
      });
      return;
    }

    logger.info('✅ Message normalized successfully', {
      userId: normalizedMessage.userId,
      messageId: normalizedMessage.messageId,
      type: normalizedMessage.type,
      text: normalizedMessage.text?.slice(0, 100),
      hasButtonId: !!normalizedMessage.buttonId,
      hasListId: !!normalizedMessage.listId,
      timestamp: normalizedMessage.timestamp
    });

    // Process message through orchestrator (same as Postman test endpoint)
    logger.info('🔄 Processing message through orchestrator...');
    await orchestrator.processMessage(normalizedMessage);
    logger.info('✅ Message processing completed');

  } catch (error) {
    logger.error('❌ Error handling webhook', { 
      error: error.message, 
      stack: error.stack,
      errorType: error.constructor.name
    });
    // Don't send error response as we already sent 200
  }
}

module.exports = {
  handleVerification,
  handleIncoming
};
