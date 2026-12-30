import UserRPG from "../../src/rpg/schema.js";
import { sendButton } from "../../src/button.js";
import { formatYen } from "../../src/rpg/core.js";
import { res } from "../../src/response.js";

export const MARKET_ITEMS = {
  __proto__: null, // supaya kata seperti "constructor" tidak dianggap barang
  onigiri: { name: "Onigiri", emoji: "🍙", stamina: 20, price: 100 },
  ramen: { name: "Ramen", emoji: "🍜", stamina: 50, price: 250 },
  matcha: { name: "Matcha", emoji: "🍵", stamina: 15, price: 75 },
  ocha: { name: "Ocha", emoji: "🍵", stamina: 30, price: 150 },
};

const market = {
  cmd: ["market", "shop", "buy"],
  category: "rpg",
  desc: "Beli makanan dan minuman untuk memulihkan stamina.",
  exec: async (m, { sock, args, command }) => {
    const cmd = command?.toLowerCase();
    let user = await UserRPG.findOne({ noWa: m.sender });
    if (!user) {
      user = new UserRPG({ noWa: m.sender });
      await user.save();
    }

    if (cmd === "market" || cmd === "shop") {
      const toRow = (key, item) => ({
        title: `${item.emoji} ${item.name}`,
        description: `Pulihkan ${item.stamina} Stamina | Harga: ${formatYen(item.price)}`,
        id: `${m.prefix}buy ${key}`,
      });

      const listButtons = [
        {
          name: "single_select",
          displayText: "Lihat Daftar Barang",
          sections: [
            { title: "🍚 Makanan", rows: [toRow("onigiri", MARKET_ITEMS.onigiri), toRow("ramen", MARKET_ITEMS.ramen)] },
            { title: "🥤 Minuman", rows: [toRow("matcha", MARKET_ITEMS.matcha), toRow("ocha", MARKET_ITEMS.ocha)] },
          ],
        },
        { name: "quick_reply", displayText: "Cek Inventory", id: `${m.prefix}inv` },
      ];

      return await sendButton(
        sock,
        m.from,
        "*🏮 7NIGHT MARKET 🏮*",
        `> _Selamat datang di pasar malam! Kami menjual makanan dan minuman untuk mengembalikan staminamu._\n\nSaldo Anda: *${formatYen(user.yen)}*`,
        "Silakan pilih barang yang ingin dibeli melalui menu di bawah.",
        listButtons
      );
    }

    if (cmd === "buy") {
      if (!args[0]) return m.reply(res.format(m.prefix, "buy", "onigiri", `Buka ${m.prefix}market untuk melihat daftar barang`));
      const itemKey = args[0].toLowerCase();
      const item = MARKET_ITEMS[itemKey];
      if (!item) return m.reply(res.warn(`Barang "${args[0]}" tidak ditemukan di pasar! Buka ${m.prefix}market untuk melihat barang.`));

      if (user.yen < item.price) {
        return m.reply(res.warn(`Uang Yen Anda tidak cukup untuk membeli ${item.name}!\nHarga: ${item.price} Yen\nSaldo Anda: ${user.yen} Yen`));
      }

      user.yen -= item.price;
      if (!user.inventory) user.inventory = { onigiri: 0, ramen: 0, matcha: 0, ocha: 0 };
      user.inventory[itemKey] = (user.inventory[itemKey] || 0) + 1;
      await user.save();

      return m.reply(
        `🏮 *PEMBELIAN BERHASIL* 🏮\n\nAnda telah membeli 1x *${item.emoji} ${item.name}* seharga ${item.price} Yen.\n\nSisa Yen Anda: *${user.yen} Yen*\n\nKetik *${m.prefix}inv* untuk mengecek inventory, dan *${m.prefix}use ${itemKey}* untuk mengonsumsinya.`
      );
    }
  },
};

export default market;
