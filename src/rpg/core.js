export const formatYen = (angka) =>
  `¥${(Number(angka) || 0).toLocaleString("id-ID")}`;

export const checkLevelUp = (xpSekarang, levelSekarang) => {
  const butuhXp = Number(levelSekarang) * 100;
  if (xpSekarang >= butuhXp) {
    const levelBaru = Number(levelSekarang) + 1;
    return {
      isNaik: true,
      sisaXp: xpSekarang - butuhXp,
      levelBaru,
      hadiah: levelBaru * 500,
    };
  }
  return { isNaik: false };
};

export function applyLevelUps(user) {
  const startLevel = user.level;
  let totalBonus = 0;
  while (true) {
    const up = checkLevelUp(user.exp, user.level);
    if (!up.isNaik) break;
    user.level = up.levelBaru;
    user.exp = up.sisaXp;
    user.yen += up.hadiah;
    totalBonus += up.hadiah;
  }
  if (user.level > startLevel) {
    return `\n\n🎊 *LEVEL UP!* 🎊\n📈 Level: *${startLevel}* ➔ *${user.level}*\n🎁 Bonus Kenaikan: *${formatYen(totalBonus)}*`;
  }
  return "";
}

export const getCooldown = (lastTime, cooldownMs) => {
  const sisa = (new Date(lastTime).getTime() || 0) + cooldownMs - Date.now();
  return {
    isReady: sisa <= 0,
    sisaWaktu: Math.ceil(sisa / 1000),
  };
};

export const getRandom = (min, max) =>
  Math.floor(Math.random() * (max - min + 1) + min);

export const refreshUser = async (user) => {
  if (!user) return null;
  const now = Date.now();
  if (!user.lastRegen) {
    user.lastRegen = now;
    await user.save();
    return user;
  }
  const diff = now - Number(user.lastRegen);
  const interval = 60000;

  if (diff >= interval) {
    user.stamina = Math.min(100, (user.stamina || 0) + Math.floor(diff / interval));
    user.lastRegen = now - (diff % interval);
    await user.save();
  }
  return user;
};

export function formatWait(seconds) {
  const s = Math.max(1, Math.ceil(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m} menit ${rem} detik` : `${rem} detik`;
}

export function formatDurationShort(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h} jam ${m} menit`;
  if (m > 0) return `${m} menit`;
  return `${totalSec} detik`;
}
