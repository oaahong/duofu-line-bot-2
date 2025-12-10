console.log('🚀 Starting LINE bot application...');
require('dotenv').config();
console.log('✓ Environment variables loaded');
const express = require('express');
console.log('✓ Express loaded');
const line = require('@line/bot-sdk');
console.log('✓ LINE SDK loaded');
const axios = require('axios');
console.log('✓ Axios loaded');

// --- 1. 環境變數設定 ---
const config = {
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.LINE_CHANNEL_SECRET,
};

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

// 檢查必要變數
if (!config.channelAccessToken || !config.channelSecret || !OPENAI_API_KEY) {
  console.error('錯誤: 請確認 .env 檔案中已設定 LINE_CHANNEL_ACCESS_TOKEN, LINE_CHANNEL_SECRET 與 OPENAI_API_KEY');
  // 注意：在 Render 上如果缺少變數，這裡會印出錯誤，但我們讓程式繼續跑以免直接 Crash
}

// 建立 LINE SDK Client
const client = new line.messagingApi.MessagingApiClient(config);

const app = express();

// --- 2. 狀態機與常數定義 ---
// 狀態常數
const STATES = {
  IDLE: 'IDLE', // 閒置狀態 (初始)
  
  // 課程報名流程
  COURSE_ASK_ROLE: 'COURSE_ASK_ROLE',
  COURSE_ASK_NAME: 'COURSE_ASK_NAME',
  COURSE_ASK_PHONE: 'COURSE_ASK_PHONE',
  COURSE_ASK_TYPE: 'COURSE_ASK_TYPE',

  // 接送諮詢流程
  SHUTTLE_ASK_DATE: 'SHUTTLE_ASK_DATE',
  SHUTTLE_ASK_LOCATIONS: 'SHUTTLE_ASK_LOCATIONS',
  SHUTTLE_ASK_DETAILS: 'SHUTTLE_ASK_DETAILS',

  // 輔具租賃 (簡單範例，目前僅單一回應)
  RENTAL_ASK_DATE: 'RENTAL_ASK_DATE',
  RENTAL_ASK_DRIVER: 'RENTAL_ASK_DRIVER',
  RENTAL_ASK_CONTACT: 'RENTAL_ASK_CONTACT',
};

// 模式常數
const MODES = {
  AI: 'AI',      // AI 智能客服 (預設)
  HUMAN: 'HUMAN' // 真人模式 (暫停機器人回應)
};

// --- 3. Session 管理 (In-Memory) ---
// key: userId, value: { state, mode, data: {}, tags: [] }
const userSessions = new Map();

// 取得或初始化 Session
function getSession(userId) {
  if (!userSessions.has(userId)) {
    userSessions.set(userId, {
      state: STATES.IDLE,
      mode: MODES.AI,
      data: {}, // 用於暫存表單資料
      tags: []  // 用於標記使用者
    });
  }
  return userSessions.get(userId);
}

// 重置 Session 狀態 (保留 mode 和 tags，但清空流程 data)
function resetSessionState(userId) {
  const session = getSession(userId);
  session.state = STATES.IDLE;
  session.data = {};
  // tags 不清空，保留使用者標籤
}

// --- 4. Webhook 路由 ---
// 重要：不要使用 app.use(express.json())，因為 line.middleware 會處理
app.post('/webhook', line.middleware(config), (req, res) => {
  Promise.all(req.body.events.map(handleEvent))
    .then((result) => res.json(result))
    .catch((err) => {
      console.error('Webhook Error:', err);
      // 發生錯誤時，回傳 500 給 LINE，但通常我們會希望回傳 200 避免 LINE 重試過多次
      res.status(200).end();
    });
});

// --- 5. 事件處理核心 (Handle Event) ---
async function handleEvent(event) {
  // 只處理文字訊息
  if (event.type !== 'message' || event.message.type !== 'text') {
    return Promise.resolve(null);
  }

  const userId = event.source.userId;
  const userText = event.message.text.trim();
  const session = getSession(userId);

  console.log(`[User: ${userId}] State: ${session.state}, Mode: ${session.mode}, Input: ${userText}`);

  try {
    // === A. 全域控制指令 (優先權最高) ===
    
    // 切換為 AI 模式
    if (userText === 'AI模式') {
      session.mode = MODES.AI;
      resetSessionState(userId);
      return replyText(event.replyToken, '已切換回 AI 智能助理模式，有什麼我可以幫您的嗎？');
    }

    // 切換為 真人模式
    if (userText === '真人模式') {
      session.mode = MODES.HUMAN;
      return replyText(event.replyToken, '已切換為真人模式，請稍候客服回應。');
    }

    // === B. 真人模式檢核 ===
    if (session.mode === MODES.HUMAN) {
      // 真人模式下，機器人不回應，或可做簡單 log
      console.log('真人模式中，忽略自動回應');
      return Promise.resolve(null);
    }

    // === C. 狀態機流程處理 ===
    switch (session.state) {
      case STATES.IDLE:
        return handleIdleState(event, session, userText);

      // --- 課程報名流程 ---
      case STATES.COURSE_ASK_ROLE:
        session.data.role = userText;
        session.state = STATES.COURSE_ASK_NAME;
        return replyText(event.replyToken, '了解。請問怎麼稱呼您？');

      case STATES.COURSE_ASK_NAME:
        session.data.name = userText;
        session.state = STATES.COURSE_ASK_PHONE;
        return replyText(event.replyToken, `好的 ${session.data.name}，請留下您的聯絡電話，方便我們聯繫確認。`);

      case STATES.COURSE_ASK_PHONE:
        session.data.phone = userText;
        session.state = STATES.COURSE_ASK_TYPE;
        return replyText(event.replyToken, '請問您感興趣的課程類型是？（例如：認知訓練、體適能運動、藝術創作…）');

      case STATES.COURSE_ASK_TYPE:
        session.data.courseType = userText;
        
        // 流程結束：儲存並通知
        await saveToGoogleSheet('課程預約', session.data);
        await sendEmailNotification('新課程預約', session.data);
        
        const courseReply = `感謝您！資料已收到。\n\n我們記下了：\n姓名：${session.data.name}\n電話：${session.data.phone}\n興趣：${session.data.courseType}\n\n專員會儘快與您聯繫安排試聽或說明！`;
        
        resetSessionState(userId); // 回到 IDLE
        return replyText(event.replyToken, courseReply);

      // --- 接送諮詢流程 ---
      case STATES.SHUTTLE_ASK_DATE:
        session.data.date = userText;
        session.state = STATES.SHUTTLE_ASK_LOCATIONS;
        return replyText(event.replyToken, '好的，請問「起點」和「終點」大概在哪裡？（例如：從木柵路三段到台大醫院）');
      
      case STATES.SHUTTLE_ASK_LOCATIONS:
        session.data.locations = userText;
        session.state = STATES.SHUTTLE_ASK_DETAILS;
        return replyText(event.replyToken, '請問搭乘人數？是否有輪椅、助行器等需求？');

      case STATES.SHUTTLE_ASK_DETAILS:
        session.data.details = userText;

        // 流程結束：儲存並通知
        await saveToGoogleSheet('接送諮詢', session.data);
        await sendEmailNotification('新接送需求', session.data);

        const estimatePrice = '800 - 1200'; // 模擬報價
        const shuttleReply = `收到您的需求！\n根據距離，單趟預估費用約在 $${estimatePrice} 元之間。\n\n客服專員會稍後致電給您確認精確報價與車輛狀況。`;
        
        resetSessionState(userId); // 回到 IDLE
        return replyText(event.replyToken, shuttleReply);

      default:
        // 異常狀態，重置
        resetSessionState(userId);
        return replyText(event.replyToken, '系統狀態重置，請重新輸入。');
    }

  } catch (error) {
    console.error('Handle Event Error:', error);
    return replyText(event.replyToken, '抱歉，系統目前發生一點小問題，請稍後再試。');
  }
}

// --- 6. IDLE 狀態下的關鍵字判斷邏輯 ---
async function handleIdleState(event, session, userText) {
  
  // 1. 課程報名入口
  if (userText.match(/課程報名|上課|課程/)) {
    session.state = STATES.COURSE_ASK_ROLE;
    if (!session.tags.includes('學堂-潛在學員')) session.tags.push('學堂-潛在學員');
    session.data = { type: '課程預約' };
    return replyText(event.replyToken, '想了解課程嗎？請問您是幫誰詢問呢？（照顧者 / 長輩本人 / 社工）');
  }

  // 2. 接送諮詢入口
  if (userText.match(/訂車服務|接送|訂車/)) {
    session.state = STATES.SHUTTLE_ASK_DATE;
    if (!session.tags.includes('接送-照顧者')) session.tags.push('接送-照顧者');
    session.data = { type: '接送諮詢' };
    return replyText(event.replyToken, '【多扶接送 預約諮詢】\n\n請告訴我您預計用車的「日期」與「出發時間」？（例如：下週三早上9點）');
  }

  // 3. 其他靜態按鈕回應
  if (userText === '輔具租賃') {
    return replyText(event.replyToken, '輔具租賃目前提供輪椅、助行器等服務。\n\n請先簡單描述您的需求並留下聯絡電話，專員會與您聯繫。');
  }

  if (userText === '長照資源懶人包') {
    return replyText(event.replyToken, '這裡是多扶為您整理的長照資源懶人包：\n\n1️⃣ 家庭照顧者支持\n2️⃣ 社區據點與課程\n3️⃣ 政府補助資訊\n\n如需詳細連結，歡迎留下 Email 或請真人客服協助。');
  }

  if (userText === '諮詢顧問') {
    return replyText(event.replyToken, '若您需要專人諮詢，請簡要說明您的狀況（例如：家中長輩年齡、行動狀況），\n\n我們會安排顧問與您聯繫。');
  }

  if (userText === '企業會員綁定') {
    return replyText(event.replyToken, '企業會員綁定功能即將開放。\n\n如果您是企業 HR 或窗口，歡迎留下公司名稱與聯絡方式，我們會主動與您聯繫。');
  }

  // 4. 無法識別的指令 -> 呼叫 OpenAI 進行 AI 回覆
  return callOpenAI(event.replyToken, userText);
}

// --- 7. OpenAI 整合 ---
async function callOpenAI(replyToken, userMessage) {
  try {
    const systemPrompt = `
      你是「多扶學堂 & 多扶接送」的溫暖客服助理。
      多扶學堂：文山區為主的熟齡課程（認知、體適能、喜劇工作坊）。
      多扶接送：無障礙接送服務（輪椅接送、爬梯機）。
      
      原則：
      1. 不提供醫療診斷，只能給一般建議並鼓勵就醫或詢問專業人員。
      2. 價格只提供「合理區間」並鼓勵預約諮詢以獲得精確報價。
      3. 使用 繁體中文，語氣親切、像跟家人說話，要有同理心。
      4. 回答要簡潔有力，不要長篇大論。
    `;

    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-3.5-turbo',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage }
        ],
        temperature: 0.7,
        max_tokens: 300
      },
      {
        headers: {
          'Authorization': `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const aiReply = response.data.choices[0].message.content.trim();
    return replyText(replyToken, aiReply);

  } catch (error) {
    console.error('OpenAI API Error:', error.response ? error.response.data : error.message);
    return replyText(replyToken, '抱歉，我現在腦袋有點打結，請稍後再試，或輸入「真人模式」讓同事幫您。');
  }
}

// --- 8. 輔助函式 ---

// 發送文字訊息 (Line SDK wrapper)
function replyText(replyToken, text) {
  return client.replyMessage({
    replyToken,
    messages: [{ type: 'text', text: text }],
  });
}

// 模擬寫入 Google Sheet
async function saveToGoogleSheet(type, data) {
  console.log(`[Google Sheet] 寫入資料 (${type}):`, JSON.stringify(data, null, 2));
  return Promise.resolve();
}

// 模擬寄送 Email
async function sendEmailNotification(subject, data) {
  console.log(`[Email] 寄送通知 (${subject}):`, JSON.stringify(data, null, 2));
  return Promise.resolve();
}

// --- 9. 啟動伺服器 ---
const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`LINE bot listening on port ${port}`);
});
