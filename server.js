const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

let gameRoom = {
  players: {},
  calledNumbers: [],
  isGameRunning: false,
  potAmount: 0
};

function startGameLoop() {
  if (gameRoom.isGameRunning) return;
  gameRoom.isGameRunning = true;
  gameRoom.calledNumbers = [];

  let allNumbers = Array.from({ length: 75 }, (_, i) => i + 1);
  allNumbers.sort(() => Math.random() - 0.5);

  const interval = setInterval(() => {
    if (allNumbers.length === 0 || !gameRoom.isGameRunning) {
      clearInterval(interval);
      gameRoom.isGameRunning = false;
      io.emit('game_over', { message: 'ጨዋታው አልቋል!' });
      return;
    }

    const nextNumber = allNumbers.pop();
    gameRoom.calledNumbers.push(nextNumber);

    io.emit('new_number', {
      number: nextNumber,
      calledNumbers: gameRoom.calledNumbers
    });
  }, 3000);
}

io.on('connection', (socket) => {
  socket.on('register_player', (phone) => {
    gameRoom.players[socket.id] = { phone: phone, balance: 100 };
    socket.emit('balance_update', 100);
  });

  socket.on('join_game', (betAmount) => {
    let player = gameRoom.players[socket.id];
    if (player && player.balance >= betAmount) {
      player.balance -= betAmount;
      gameRoom.potAmount += betAmount;
      socket.emit('balance_update', player.balance);
      io.emit('pot_update', gameRoom.potAmount);
      
      if (Object.keys(gameRoom.players).length >= 2) {
        startGameLoop();
      }
    } else {
      socket.emit('error_msg', 'በቂ ቀሪ ሂሳብ የለዎትም!');
    }
  });

  socket.on('claim_bingo', () => {
    let player = gameRoom.players[socket.id];
    if (player && gameRoom.isGameRunning) {
      gameRoom.isGameRunning = false;
      let winnerPrize = gameRoom.potAmount * 0.80;
      player.balance += winnerPrize;

      io.emit('winner_announced', {
        winner: player.phone,
        prize: winnerPrize
      });
      socket.emit('balance_update', player.balance);
      gameRoom.potAmount = 0;
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
