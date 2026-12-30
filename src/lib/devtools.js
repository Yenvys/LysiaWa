export async function replyFull(m, text, { code = false } = {}) {
  const str = String(text);
  const chunkSize = 60000;
  for (let i = 0; i < str.length || i === 0; i += chunkSize) {
    const part = str.slice(i, i + chunkSize);
    await m.reply(code ? `\`\`\`${part}\`\`\`` : part);
  }
}
