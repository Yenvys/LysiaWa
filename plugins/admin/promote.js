import { createRolePlugin } from "../../src/lib/groupRole.js";

const promotePlugin = createRolePlugin(
  "promote",
  ["promote", "up", "admin"],
  "Menaikkan jabatan anggota menjadi admin grup",
  "Menaikkan anggota menjadi admin grup",
  "mempromosikan",
  "Gagal mempromosikan anggota"
);

export default promotePlugin;
