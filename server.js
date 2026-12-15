const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const limiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 100
});
app.use(limiter);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "EthioBingo@2026";
const MONGO_URI = process.env.MONGO_URI || "";

if (MONGO_URI) {
  mongoose.connect(MONGO_URI)
    .then(() => console.log("✅ ቋሚ ዳታቤዝ (MongoDB) ተገናኝቷል!"))
    .catch(err => console.error("❌ የዳታቤዝ ስህተት:", err));
}

const UserSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  balance: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});
const TransactionSchema = new mongoose.Schema({
  phone: String,
  type: String,
  amount: Number,
  reference: String,
  status: { type: String, default: 'PENDING' },
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', UserSchema);
const Transaction = mongoose.model('Transaction', TransactionSchema);

let memoryUsers = {};
let memoryTransactions = [];
let adminTotalProfit = 0;

let rooms = {
  10: { players: {}, calledNumbers: [], isRunning: false, pot: 0 },
  50: { players: {}, calledNumbers: [], isRunning: false, pot: 0 },
  100: { players: {}, calledNumbers: [], isRunning: false, pot: 0 }
};

function generateServerBoard() {
  let board = Array.from({ length: 5 }, () => Array(5).fill(0));
  for (let col = 0; col < 5; col++) {
    let nums = Array.from({ length: 15 }, (_, i) => col * 15 + i + 1);
    nums.sort(() => Math.random() - 0.5);
    for (let row = 0; row < 5; row++) {
      board[row][col] = nums[row];
    }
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
  const timer = setInterval(async () => {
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

  let txs = MONGO_URI ? await Transaction.find().sort({ createdAt: -1 }).limit(30) : memoryTransactions;
  let rows = txs.map((t, idx) => `
    <tr style="border-bottom:1px solid #ddd;">
      <td>${t.phone}</td>
      <td><b>${t.type}</b></td>
      <td>${t.amount} ብር</td>
      <td>${t.reference}</td>
      <td>${t.status}</td>
      <td>
        ${t.status === 'PENDING' ? `
          <form method="POST" action="/admin/approve?pass=${ADMIN_PASSWORD}" style="display:inline;">
            <input type="hidden" name="id" value="${MONGO_URI ? t._id : idx}"/>
            <button style="background:green;color:white;border:none;padding:6px 10px;border-radius:4px;">አጽድቅ (Approve)</button>
          </form>
        ` : '✅'}
      </td>
    </tr>
  `).join('');

  res.send(`
    <body style="font-family:sans-serif;padding:20px;background:#f4f6f8;">
      <div style="background:#1b5e20;color:white;padding:20px;border-radius:12px;">
        <h2>👑 ኢትዮ ቢንጎ - የቢዝነስ መቆጣጠሪያ (Admin)</h2>
        <h3>💰 የእርስዎ ጠቅላላ ትርፍ (20%): ${adminTotalProfit.toFixed(2)} ብር</h3>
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
  let id = req.body.id;

  if (MONGO_URI) {
    let tx = await Transaction.findById(id);
    if (tx && tx.status === 'PENDING') {
      tx.status = 'APPROVED';
      await tx.save();
      if (tx.type === 'DEPOSIT') {
        await User.findOneAndUpdate({ phone: tx.phone }, { $inc: { balance: tx.amount } });
      }
    }
  } else {
    let tx = memoryTransactions[id];
    if (tx && tx.status === 'PENDING') {
      tx.status = 'APPROVED';
      if (tx.type === 'DEPOSIT' && memoryUsers[tx.phone]) {
        memoryUsers[tx.phone].balance += Number(tx.amount);
      }
    }
  }
  res.redirect(`/admin?pass=${ADMIN_PASSWORD}`);
});

io.on('connection', (socket) => {
  socket.on('register_player', async (phone) => {
    socket.phone = phone;
    if (MONGO_URI) {
      let user = await User.findOne({ phone });
      if (!user) user = await User.create({ phone, balance: 0 });
      socket.emit('balance_update', user.balance);
    } else {
      if (!memoryUsers[phone]) memoryUsers[phone] = { phone, balance: 0 };
      socket.emit('balance_update', memoryUsers[phone].balance);
    }
  });

  socket.on('wallet_request', async (data) => {
    let { phone, type, amount, reference } = data;
    amount = Number(amount);
    if (amount <= 0) return;

    if (type === 'WITHDRAW') {
      let currentBal = MONGO_URI ? (await User.findOne({ phone }))?.balance : memoryUsers[phone]?.balance;
      if (!currentBal || currentBal < amount) {
        return socket.emit('error_msg', 'ለማውጣት በቂ ቀሪ ሂሳብ የለዎትም!');
      }
      if (MONGO_URI) await User.findOneAndUpdate({ phone }, { $inc: { balance: -amount } });
      else memoryUsers[phone].balance -= amount;
      socket.emit('balance_update', currentBal - amount);
    }

    if (MONGO_URI) {
      await Transaction.create({ phone, type, amount, reference });
    } else {
      memoryTransactions.unshift({ phone, type, amount, reference, status: 'PENDING' });
    }
    socket.emit('info_msg', 'ጥያቄዎ ለአስተዳዳሪ ተልኳል፤ በጥቂት ደቂቃ ውስጥ ይጸድቃል!');
  });

  socket.on('join_room', async (bet) => {
    let room = rooms[bet];
    let phone = socket.phone;
    if (!room || !phone) return;

    let userBal = MONGO_URI ? (await User.findOne({ phone }))?.balance : memoryUsers[phone]?.balance;
    if (!userBal || userBal < bet) {
      return socket.emit('error_msg', 'በቂ ቀሪ ሂሳብ የለዎትም! እባክዎ መጀመሪያ ገቢ (Deposit) ያድርጉ።');
    }

    if (MONGO_URI) await User.findOneAndUpdate({ phone }, { $inc: { balance: -bet } });
    else memoryUsers[phone].balance -= bet;

    socket.emit('balance_update', userBal - bet);
    socket.join(`room_${bet}`);

    let serverBoard = generateServerBoard();
    room.players[socket.id] = { phone, board: serverBoard };
    room.pot += bet;

    socket.emit('room_joined', { bet, board: serverBoard, pot: room.pot });
    io.to(`room_${bet}`).emit('pot_update', room.pot);

    if (Object.keys(room.players).length >= 2) {
      startRoomLoop(bet);
    }
  });

  socket.on('claim_bingo', async (bet) => {
    let room = rooms[bet];
    let player = room?.players[socket.id];
    if (!room || !player || !room.isRunning) return;

    if (verifyWinOnServer(player.board, room.calledNumbers)) {
      room.isRunning = false;
      let winnerPrize = room.pot * 0.80;
      let commission = room.pot * 0.20;
      adminTotalProfit += commission;

      if (MONGO_URI) {
        let u = await User.findOneAndUpdate({ phone: player.phone }, { $inc: { balance: winnerPrize } }, { new: true });
        socket.emit('balance_update', u.balance);
      } else {
        memoryUsers[player.phone].balance += winnerPrize;
        socket.emit('balance_update', memoryUsers[player.phone].balance);
      }

      io.to(`room_${bet}`).emit('winner_announced', { winner: player.phone, prize: winnerPrize });
      room.pot = 0;
      room.players = {};
    } else {
      socket.emit('error_msg', '❌ ሐሰተኛ ቢንጎ! 5 መስመር አልሞሉም።');
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Secure Bingo Server running on port ${PORT}`));
