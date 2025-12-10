require('dotenv').config();
const express = require('express');
console.log('Express loaded');
const app = express();
console.log('App created');
const port = process.env.PORT || 3000;
console.log(`Port: ${port}`);
app.listen(port, () => {
  console.log(`Listening on port ${port}`);
});
console.log('Listener registered');
