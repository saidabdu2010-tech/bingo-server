const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(rateLimit({ windowMs: 60 * 1000, max: 100 }));

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "EthioBingo@2026";
const MONGO_URI = process.env.MONGO_URI || "";
let APK_DOWNLOAD_URL = process.env.APK_URL || "#";

if (MONGO_URI) {
  mongoose.connect(MONGO_URI)
    .then(() => console.log("✅ MongoDB Connected"))
    .catch(err => console.error("❌ DB Error:", err));
}

const User = mongoose.model('User', new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  passwordHash: { type: String, required: true },
  balance: { type: Number, default: 0 }
}));

const Transaction = mongoose.model('Transaction', new mongoose.Schema({
  phone: String,
  type: String,
  amount: Number,
  reference: String,
  status: { type: String, default: 'PENDING' },
  createdAt: { type: Date, default: Date.now }
}));

let adminTotalProfit = 0;
let rooms = {
  10: { players: {}, calledNumbers: [], isRunning: false, pot: 0 },
  50: { players: {}, calledNumbers: [], isRunning: false, pot: 0 },
  100: { players: {}, calledNumbers: [], isRunning: false, pot: 0 }
};

function generateServerBoard() {
  let board = Array.from({ length: 5 }, () => Array(5).fill(0));
  for (let col = 0; col < 5; col++) {
    let nums = Array.from({ length: 15 }, (_, i) => col * 15 + i + 1).sort(() => Math.random() - 0.5);
    for (let row = 0; row < 5; row++) board[row][col] = nums[row];
  }
  board[2][2] = 0;
  return board;
}

function verifyWinOnServer(board, calledNumbers) {
  let isMarked = (r, c) => (r === 2 && c === 2) || calledNumbers.includes(board[r][c]);
  for (let i = 0; i < 5; i++) {
    if ([0, 1, 2, 3, 4].every(c => isMarked(i, c))) return true;
    if ([0, 1, 2, 3, 4].every(r => isMarked(r, i))) return true;
  }
  if ([0, 1, 2, 3, 4].every(i => isMarked(i, i))) return true;
  if ([0, 1, 2, 3, 4].every(i => isMarked(i, 4 - i))) return true;
  return false;
}

function startRoomLoop(bet) {
  let room = rooms[bet];
  if (room.isRunning) return;
  room.isRunning = true;
  room.calledNumbers = [];
  let pool = Array.from({ length: 75 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);

  const timer = setInterval(() => {
    if (pool.length === 0 || !room.isRunning) {
      clearInterval(timer);
      room.isRunning = false;
      io.to(`room_${bet}`).emit('game_over', { message: 'ጨዋታው አልቋል!' });
      return;
    }
    let num = pool.pop();
    room.calledNumbers.push(num);
    io.to(`room_${bet}`).emit('new_number', { number: num, calledNumbers: room.calledNumbers });
  }, 3000);
}

app.get('/', (req, res) => {
  res.send(`
    <html lang="am">
    <head><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>ኢትዮ ቢንጎ (Ethio Bingo)</title></head>
    <body style="font-family:sans-serif;text-align:center;background:#0D3B1E;color:white;padding:40px 20px;">
      <div style="max-width:450px;margin:auto;background:#14532D;padding:30px;border-radius:16px;box-shadow:0 4px 15px rgba(0,0,0,0.4);">
        <h1 style="color:#FFC107;margin-bottom:5px;">🎲 ኢትዮ ቢንጎ</h1>
        <p style="color:#E0E0E0;font-size:15px;">በመላ ኢትዮጵያ በቀጥታ የሚጫወቱት አስደሳች የቢንጎ ጨዋታ!</p>
        <hr style="border-color:#2E7D32;margin:20px 0;"/>
        <p style="font-size:14px;">✅ ፈጣን የቴሌብር ገቢ እና ወጪ<br>✅ 10 ብር፣ 50 ብር እና 100 ብር ክፍሎች<br>✅ ከሃከር የተጠበቀ ሲስተም</p>
        <br>
        <a href="${APK_DOWNLOAD_URL}" style="display:inline-block;background:#FFC107;color:black;padding:16px 32px;font-size:18px;font-weight:bold;text-decoration:none;border-radius:12px;">📲 አፑን ያውርዱ (Download APK)</a>
      </div>
    </body>
    </html>
  `);
});

app.get('/admin', async (req, res) => {
  if (req.query.pass !== ADMIN_PASSWORD) {
    return res.send(`
      <body style="font-family:sans-serif;text-align:center;padding:50px;background:#1b5e20;color:white;">
        <h2>🔒 ኢትዮ ቢንጎ - የአስተዳዳሪ መግቢያ</h2>
        <form method="GET" action="/admin">
          <input type="password" name="pass" placeholder="የአስተዳዳሪ ሚስጥር ቃል" style="padding:12px;font-size:16px;border-radius:8px;border:none;" required/>
          <br><br>
          <button type="submit" style="padding:12px 24px;font-size:16px;background:#ffb300;border:none;border-radius:8px;font-weight:bold;">ግባ</button>
        </form>
      </body>
    `);
  }

  let txs = await Transaction.find().sort({ createdAt: -1 }).limit(30);
  let usersCount = await User.countDocuments();
  let rows = txs.map(t => `
    <tr style="border-bottom:1px solid #ddd;">
      <td>${t.phone}</td>
      <td><b>${t.type}</b></td>
      <td>${t.amount} ብር</td>
      <td>${t.reference}</td>
      <td>${t.status}</td>
      <td>
        ${t.status === 'PENDING' ? `
          <form method="POST" action="/admin/approve?pass=${ADMIN_PASSWORD}" style="display:inline;">
            <input type="hidden" name="id" value="${t._id}"/>
            <button style="background:green;color:white;border:none;padding:6px 10px;border-radius:4px;">አጽድቅ</button>
          </form>
        ` : '✅'}
      </td>
    </tr>
  `).join('');

  res.send(`
    <body style="font-family:sans-serif;padding:20px;background:#f4f6f8;">
      <div style="background:#1b5e20;color:white;padding:20px;border-radius:12px;">
        <h2>👑 ኢትዮ ቢንጎ - የቢዝነስ መቆጣጠሪያ (Admin)</h2>
        <h3>💰 ጠቅላላ ትርፍ (20%): ${adminTotalProfit.toFixed(2)} ብር | 👥 ተጫዋቾች: ${usersCount}</h3>
      </div>
      <h3>📋 የገቢ (Deposit) እና ወጪ (Withdraw) ጥያቄዎች</h3>
      <table style="width:100%;background:white;border-collapse:collapse;text-align:left;">
        <tr style="background:#e8f5e9;"><th>ስልክ</th><th>አይነት</th><th>መጠን</th><th>ማጣቀሻ (Ref)</th><th>ሁኔታ</th><th>እርምጃ</th></tr>
        ${rows || '<tr><td colspan="6" style="padding:15px;">እስካሁን ምንም ጥያቄ የለም</td></tr>'}
      </table>
    </body>
  `);
});

app.post('/admin/approve', async (req, res) => {
  if (req.query.pass !== ADMIN_PASSWORD) return res.status(403).send('Unauthorized');
  let tx = await Transaction.findById(req.body.id);
  if (tx && tx.status === 'PENDING') {
    tx.status = 'APPROVED';
    await tx.save();
    if (tx.type === 'DEPOSIT') {
      await User.findOneAndUpdate({ phone: tx.phone }, { $inc: { balance: tx.amount } });
    }
  }
  res.redirect(`/admin?pass=${ADMIN_PASSWORD}`);
});

io.on('connection', (socket) => {
  socket.on('auth_player', async ({ phone, password }) => {
    try {
      let user = await User.findOne({ phone });
      if (!user) {
        const hash = await bcrypt.hash(password, 10);
        user = await User.create({ phone, passwordHash: hash, balance: 0 });
      } else {
        const isMatch = await bcrypt.compare(password, user.passwordHash);
        if (!isMatch) return socket.emit('auth_error', '❌ የተሳሳተ የይለፍ ቃል (Password)!');
      }
      socket.phone = phone;
      socket.emit('auth_success', { phone: user.phone, balance: user.balance });
    } catch (e) {
      socket.emit('auth_error', 'የመግቢያ ስህተት ተፈጥሯል።');
    }
  });

  socket.on('wallet_request', async ({ phone, type, amount, reference }) => {
    amount = Number(amount);
    if (amount <= 0 || !socket.phone) return;
    if (type === 'WITHDRAW') {
      let user = await User.findOne({ phone });
      if (!user || user.balance < amount) return socket.emit('error_msg', 'በቂ ቀሪ ሂሳብ የለዎትም!');
      user.balance -= amount;
      await user.save();
      socket.emit('balance_update', user.balance);
    }
    await Transaction.create({ phone, type, amount, reference });
    socket.emit('info_msg', 'ጥያቄዎ ለአስተዳዳሪ ተልኳል!');
  });

  socket.on('join_room', async (bet) => {
    let room = rooms[bet];
    let phone = socket.phone;
    if (!room || !phone) return;
    let user = await User.findOne({ phone });
    if (!user || user.balance < bet) return socket.emit('error_msg', 'በቂ ቀሪ ሂሳብ የለዎትም!');

    user.balance -= bet;
    await user.save();
    socket.emit('balance_update', user.balance);
    socket.join(`room_${bet}`);

    let serverBoard = generateServerBoard();
    room.players[socket.id] = { phone, board: serverBoard };
    room.pot += bet;

    socket.emit('room_joined', { bet, board: serverBoard, pot: room.pot });
    io.to(`room_${bet}`).emit('pot_update', room.pot);
    if (Object.keys(room.players).length >= 2) startRoomLoop(bet);
  });

  socket.on('claim_bingo', async (bet) => {
    let room = rooms[bet];
    let player = room?.players[socket.id];
    if (!room || !player || !room.isRunning) return;

    if (verifyWinOnServer(player.board, room.calledNumbers)) {
      room.isRunning = false;
      let winnerPrize = room.pot * 0.80;
      adminTotalProfit += room.pot * 0.20;
      let u = await User.findOneAndUpdate({ phone: player.phone }, { $inc: { balance: winnerPrize } }, { new: true });
      socket.emit('balance_update', u.balance);
      io.to(`room_${bet}`).emit('winner_announced', { winner: player.phone, prize: winnerPrize });
      room.pot = 0;
      room.players = {};
    } else {
      socket.emit('error_msg', '❌ ሐሰተኛ ቢንጎ! 5 መስመር አልሞሉም።');
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on ${PORT}`));
