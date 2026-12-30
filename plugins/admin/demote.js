import { createRolePlugin } from "../../src/lib/groupRole.js";

const demotePlugin = createRolePlugin(
  "demote",
  ["demote", "down", "unadmin"],
  "Menurunkan jabatan admin menjadi anggota biasa",
  "Menurunkan jabatan admin menjadi anggota biasa",
  "menurunkan",
  "Gagal menurunkan jabatan"
);

export default demotePlugin;
