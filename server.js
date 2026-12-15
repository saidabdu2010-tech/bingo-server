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
app.use(rateLimit({ windowMs: 60 * 1000, max: 100 }));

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
  coins: { type: Number, default: 100 } // አዲስ ተጫዋች 100 ነፃ ኮይን ያገኛል
}));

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

// ለመላ ኢትዮጵያ ማውረጃ ድረ-ገጽ
app.get('/', (req, res) => {
  res.send(`
    <html lang="am">
    <head><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>ኢትዮ ቢንጎ (Ethio Bingo)</title></head>
    <body style="font-family:sans-serif;text-align:center;background:#0D3B1E;color:white;padding:40px 20px;">
      <div style="max-width:450px;margin:auto;background:#14532D;padding:30px;border-radius:16px;">
        <h1 style="color:#FFC107;">🎲 ኢትዮ ቢንጎ</h1>
        <p style="font-size:16px;">በነፃ ነጥብ (Free Coins) ከጓደኞችዎ ጋር በቀጥታ የሚጫወቱት አስደሳች የቢንጎ ጨዋታ!</p>
        <p>✅ ሲመዘገቡ 100 ነፃ ኮይን ስጦታ<br>✅ 10፣ 50 እና 100 ኮይን ክፍሎች</p>
        <br>
        <a href="${APK_DOWNLOAD_URL}" style="display:inline-block;background:#FFC107;color:black;padding:16px 32px;font-size:18px;font-weight:bold;text-decoration:none;border-radius:12px;">📲 አፑን በነፃ ያውርዱ (Download APK)</a>
      </div>
    </body>
    </html>
  `);
});

io.on('connection', (socket) => {
  socket.on('auth_player', async ({ phone, password }) => {
    try {
      let user = await User.findOne({ phone });
      if (!user) {
        const hash = await bcrypt.hash(password, 10);
        user = await User.create({ phone, passwordHash: hash, coins: 100 });
      } else {
        const isMatch = await bcrypt.compare(password, user.passwordHash);
        if (!isMatch) return socket.emit('auth_error', '❌ የተሳሳተ የይለፍ ቃል (Password)!');
      }
      socket.phone = phone;
      socket.emit('auth_success', { phone: user.phone, coins: user.coins });
    } catch (e) {
      socket.emit('auth_error', 'የመግቢያ ስህተት ተፈጥሯል።');
    }
  });

  // ማስታወቂያ (AdMob Video) ሲታይ +50 ነፃ ኮይን መስጠት
  socket.on('ad_reward', async () => {
    if (!socket.phone) return;
    let user = await User.findOneAndUpdate({ phone: socket.phone }, { $inc: { coins: 50 } }, { new: true });
    if (user) {
      socket.emit('coins_update', user.coins);
      socket.emit('info_msg', '🎉 እንኳን ደስ አለዎት! +50 ነፃ ኮይን አግኝተዋል!');
    }
  });

  socket.on('join_room', async (bet) => {
    let room = rooms[bet];
    let phone = socket.phone;
    if (!room || !phone) return;
    let user = await User.findOne({ phone });
    if (!user || user.coins < bet) return socket.emit('error_msg', 'በቂ ኮይን የለዎትም! ከላይ ቪዲዮ አይተው ነፃ ኮይን ያግኙ።');

    user.coins -= bet;
    await user.save();
    socket.emit('coins_update', user.coins);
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
      let winnerPrize = room.pot;
      let u = await User.findOneAndUpdate({ phone: player.phone }, { $inc: { coins: winnerPrize } }, { new: true });
      socket.emit('coins_update', u.coins);
      io.to(`room_${bet}`).emit('winner_announced', { winner: player.phone, prize: winnerPrize });
      room.pot = 0;
      room.players = {};
    } else {
      socket.emit('error_msg', '❌ ሐሰተኛ ቢንጎ! 5 መስመር አልሞሉም።');
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Free Coins Bingo Server on ${PORT}`));
