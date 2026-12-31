import UserRPG from "../../src/rpg/schema.js";
import { applyLevelUps, refreshUser } from "../../src/rpg/core.js";
import { res } from "../../src/response.js";

const SESSION_TIMEOUT_MS = 5 * 60 * 1000;

const LOOT_TABLE = [
  { item: "iron", icon: "⛏️", chance: 40, min: 1, max: 5 },
  { item: "gold", icon: "🪙", chance: 20, min: 1, max: 3 },
  { item: "diamond", icon: "💎", chance: 5, min: 1, max: 2 },
  { item: "potion", icon: "🧪", chance: 30, min: 1, max: 3 },
  { item: "herb", icon: "🌿", chance: 25, min: 2, max: 6 },
];

const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function createAdventurePlugin(cfg) {
  const sessions = new Map();

  function getActive(sender) {
    const s = sessions.get(sender);
    if (!s) return null;
    if (Date.now() - s.time > SESSION_TIMEOUT_MS) {
      sessions.delete(sender);
      return null;
    }
    return s;
  }

  return {
    cmd: cfg.cmd,
    category: "games",
    desc: cfg.desc,
    exec: async (m) => {
      const existing = getActive(m.sender);
      if (existing) {
        return m.reply(
          `⚔️ *SESI ${cfg.title.toUpperCase()} MASIH AKTIF*\n\n` +
            `> Balas pesan bot dengan pilihan angka lokasi, \`serang\` / \`lari\`, atau ketik \`batal\`.`
        );
      }

      let user = await UserRPG.findByAnyJid(m.sender);
      if (!user) {
        return m.reply(res.warn(`Kamu belum terdaftar RPG. Ketik \`${m.prefix}daftar\` terlebih dahulu!`));
      }
      user = await refreshUser(user);

      const list = cfg.locations
        .map((loc) =>
          user.level >= loc.level
            ? `🔓 *${loc.id}.* ${loc.name} (Lv ${loc.level}+)`
            : `> 🔒 *${loc.id}.* ${loc.name} (Butuh Lv ${loc.level})`
        )
        .join("\n");

      const sent = await m.reply(
        `${cfg.icon} *${cfg.lobbyTitle}*\n\n` +
          `📊 *Statistik:* Level *${user.level}* | Stamina *${user.stamina}/100*\n\n` +
          `${list}\n\n` +
          `> 💡 Reply pesan ini dengan *angka* lokasi yang terbuka (contoh: \`1\`) atau ketik \`batal\`.`
      );

      sessions.set(m.sender, {
        stage: "lobby",
        time: Date.now(),
        lastMsgId: sent?.key?.id || "",
      });
    },

    after: async (m) => {
      if (!m.quoted || !m.body) return;
      const sesi = sessions.get(m.sender);
      if (!sesi) return;

      if (Date.now() - sesi.time > SESSION_TIMEOUT_MS) {
        sessions.delete(m.sender);
        if (m.quoted.id === sesi.lastMsgId) {
          await m.reply(`⏰ *Sesi ${cfg.title} kedaluwarsa!* Mulai lagi dengan \`${m.prefix || "."}${cfg.cmd[0]}\`.`);
        }
        return;
      }

      if (sesi.lastMsgId && m.quoted.id !== sesi.lastMsgId) return;

      const text = m.body.trim().toLowerCase();
      if (["batal", "cancel", "keluar"].includes(text)) {
        sessions.delete(m.sender);
        return m.reply(`🚪 Kamu keluar dari ${cfg.title} dengan selamat.`);
      }

      let user = await UserRPG.findByAnyJid(m.sender);
      if (!user) {
        sessions.delete(m.sender);
        return;
      }
      user = await refreshUser(user);

      if (sesi.stage === "lobby") {
        const choice = parseInt(text, 10);
        const loc = cfg.locations.find((l) => l.id === choice);
        if (!loc) {
          return m.reply(`❌ Pilihan *${text}* tidak ditemukan.`);
        }
        if (user.level < loc.level) {
          return m.reply(`🔒 Level kamu (*Lv ${user.level}*) belum cukup untuk *${loc.name}* (butuh *Lv ${loc.level}*).`);
        }
        if (user.stamina < 30) {
          return m.reply(`⚡ Stamina tidak cukup (*${user.stamina}/30*). Gunakan \`${m.prefix || "."}rest\` atau tunggu regenerasi.`);
        }

        user.stamina -= 30;
        await user.save();

        const monster = loc.monsters[Math.floor(Math.random() * loc.monsters.length)];
        const monsterPower = loc.level * 10 + randInt(0, 29);

        const sent = await m.reply(
          `${cfg.enterIcon} *MEMASUKI ${loc.name.toUpperCase()}*\n` +
            `> ⚡ Stamina -30 (Sisa: *${user.stamina}*)\n\n` +
            `Seekor *👹 ${monster}* muncul menghadang!\n\n` +
            `> Balas pesan ini dengan \`serang\` untuk melawan atau \`lari\` untuk kabur.`
        );

        sessions.set(m.sender, {
          stage: "encounter",
          loc,
          monster,
          monsterPower,
          time: Date.now(),
          lastMsgId: sent?.key?.id || "",
        });
        return;
      }

      if (sesi.stage === "encounter") {
        if (["lari", "kabur", "run"].includes(text)) {
          sessions.delete(m.sender);
          if (Math.random() < 0.7) {
            return m.reply(`🏃‍♂️ *BERHASIL KABUR!*\nKamu selamat dari kejaran *${sesi.monster}* tanpa hadiah.`);
          }
          user.stamina = Math.max(0, user.stamina - 10);
          await user.save();
          return m.reply(`💥 *GAGAL KABUR!*\n*${sesi.monster}* sempat menyerangmu! Stamina berkurang *-10*.`);
        }

        if (!["serang", "attack", "lawan"].includes(text)) return;

        sessions.delete(m.sender);
        const userPower = 10 + user.level * 4 + randInt(0, 20);
        const win = userPower >= sesi.monsterPower || Math.random() > 0.4;

        if (win) {
          const expReward = Math.floor(150 * (sesi.loc.level / 2) + Math.random() * 200);
          const goldReward = randInt(sesi.loc.minReward, sesi.loc.maxReward);
          user.exp += expReward;
          user.yen += goldReward;

          const lootLines = [];
          for (const loot of LOOT_TABLE) {
            if (Math.random() * 100 < loot.chance * (sesi.loc.dropChance / 50)) {
              const qty = randInt(loot.min, loot.max);
              user.inventory[loot.item] = (Number(user.inventory[loot.item]) || 0) + qty;
              lootLines.push(`${loot.icon} ${loot.item} (x${qty})`);
            }
          }

          const lvlMsg = applyLevelUps(user);
          await user.save();

          return m.reply(
            `🎉 *KEMENANGAN!*\n` +
              `Kamu berhasil mengalahkan *${sesi.monster}*!\n\n` +
              `> ✨ EXP: *+${expReward}*\n` +
              `> 💰 ${cfg.currency}: *+¥${goldReward.toLocaleString("id-ID")}*` +
              (lootLines.length ? `\n\n*📦 Loot:*\n> ${lootLines.join("\n> ")}` : "") +
              lvlMsg
          );
        }

        const lost = Math.min(user.yen, randInt(50, 200));
        user.yen = Math.max(0, user.yen - lost);
        user.stamina = Math.max(0, user.stamina - 15);
        await user.save();

        return m.reply(
          `💀 *KALAH!*\n` +
            `*${sesi.monster}* terlalu kuat!\n\n` +
            `> 💸 Uang jatuh: *-¥${lost.toLocaleString("id-ID")}*\n` +
            `> ⚡ Stamina: *-15*`
        );
      }
    },
  };
}

const dungeon = createAdventurePlugin({
  cmd: ["dungeon", "dg", "labirin"],
  title: "Dungeon",
  lobbyTitle: "LOBI DUNGEON",
  icon: "🏰",
  enterIcon: "🚪",
  currency: "Yen",
  desc: "Jelajahi dungeon dan lawan monster untuk EXP, Yen, dan loot RPG",
  locations: [
    { id: 1, name: "🌲 Hutan Gelap", level: 1, monsters: ["Goblin Liar", "Slime Raksasa", "Serigala Malam", "Bandit Hutan"], minReward: 100, maxReward: 300, dropChance: 40 },
    { id: 2, name: "🍄 Rawa Beracun", level: 5, monsters: ["Kodok Mutan", "Pohon Berjalan", "Laba-laba Racun", "Viper Rawa"], minReward: 250, maxReward: 500, dropChance: 45 },
    { id: 3, name: "🏰 Kastil Tua", level: 10, monsters: ["Prajurit Tengkorak", "Zombie Kelaparan", "Hantu Penasaran", "Gargoyle Batu"], minReward: 400, maxReward: 800, dropChance: 50 },
    { id: 4, name: "🏜️ Padang Pasir Kematian", level: 15, monsters: ["Kalajengking Raksasa", "Mummy Bangkit", "Worm Gurun", "Jin Jahat"], minReward: 600, maxReward: 1200, dropChance: 55 },
    { id: 5, name: "🌋 Gunung Api", level: 20, monsters: ["Elemental Api", "Golem Magma", "Naga Kecil", "Hellhound"], minReward: 900, maxReward: 1700, dropChance: 60 },
    { id: 6, name: "🧊 Gua Es Abadi", level: 25, monsters: ["Golem Es", "Raksasa Frost", "Yeti Ganas", "Serigala Salju"], minReward: 1300, maxReward: 2400, dropChance: 65 },
    { id: 7, name: "☁️ Reruntuhan Langit", level: 30, monsters: ["Harpy Petir", "Griffin Liar", "Valkyrie Jatuh", "Golem Angin"], minReward: 1800, maxReward: 3300, dropChance: 70 },
    { id: 8, name: "🌊 Lautan Bayangan", level: 35, monsters: ["Kraken Bayi", "Siren Pemikat", "Hiu Hantu", "Leviathan Merah"], minReward: 2500, maxReward: 4500, dropChance: 75 },
    { id: 9, name: "🕳️ Jurang Ketiadaan", level: 40, monsters: ["Malaikat Kematian", "Void Walker", "Shadow Fiend", "Behemoth"], minReward: 3500, maxReward: 6000, dropChance: 80 },
    { id: 10, name: "👹 Neraka Terdalam", level: 50, monsters: ["Iblis Merah", "Succubus Mematikan", "Cerberus", "Raja Iblis"], minReward: 5000, maxReward: 10000, dropChance: 90 },
  ],
});

const kyubigame = createAdventurePlugin({
  cmd: ["kyubigame", "kyubi", "naruto", "shinobi"],
  title: "Misi Shinobi",
  lobbyTitle: "LOBI SHINOBI",
  icon: "⛩️",
  enterIcon: "⛩️",
  currency: "Ryo (Yen)",
  desc: "Jalankan misi dunia shinobi dan kalahkan musuh ninja",
  locations: [
    { id: 1, name: "🍃 Desa Konoha", level: 1, monsters: ["Genin Pemula", "Bandit Liar", "Anjing Hutan", "Ninja Pengintai"], minReward: 100, maxReward: 300, dropChance: 40 },
    { id: 2, name: "🌳 Hutan Kematian", level: 5, monsters: ["Ninja Otogakure", "Harimau Raksasa", "Lipan Racun", "Ular Orochimaru"], minReward: 250, maxReward: 500, dropChance: 45 },
    { id: 3, name: "☁️ Padang Petir", level: 10, monsters: ["Ninja Kumo", "Samurai Besi", "Burung Hantu Petir", "Serigala Listrik"], minReward: 400, maxReward: 800, dropChance: 50 },
    { id: 4, name: "🦇 Gua Akatsuki", level: 15, monsters: ["Klon Zetsu Putih", "Kelelawar Beracun", "Boneka Sasori", "Ninja Pelarian"], minReward: 600, maxReward: 1200, dropChance: 55 },
    { id: 5, name: "🌊 Lembah Akhir", level: 25, monsters: ["Ninja Pembunuh", "Mizukage Klon", "Uchiha Hantu", "Patung Golem"], minReward: 900, maxReward: 1700, dropChance: 60 },
    { id: 6, name: "💥 Medan Perang Shinobi", level: 35, monsters: ["Zetsu Raksasa", "Edo Tensei Kage", "Shinobi Undead", "Pasukan Klon"], minReward: 1300, maxReward: 2400, dropChance: 65 },
    { id: 7, name: "🦊 Kurama's Cage", level: 50, monsters: ["Chakra Ekor Sembilan", "Kyubi Liar", "Kurama Kegelapan", "Roh Bijuu"], minReward: 2500, maxReward: 4500, dropChance: 75 },
  ],
});

export default [dungeon, kyubigame];
