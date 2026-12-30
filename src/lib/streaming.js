export const CINEMETA_URL = "https://v3-cinemeta.strem.io";
export const STREAM_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export const editWait = (sock, m, waitMsg, text) =>
  sock.sendMessage(m.from, { text, edit: waitMsg.key });
