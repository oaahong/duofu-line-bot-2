require('dotenv').config();
console.log('Starting test...');
const line = require('@line/bot-sdk');
console.log('LINE SDK loaded');
const config = {
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.LINE_CHANNEL_SECRET,
};
console.log('Config created:', { token: !!config.channelAccessToken, secret: !!config.channelSecret });
const client = new line.messagingApi.MessagingApiClient(config);
console.log('Client created');
console.log('Test completed successfully');
