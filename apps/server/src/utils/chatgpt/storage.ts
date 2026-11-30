import { secrets } from "bun";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { constants, lstat, mkdir, open, writeAtomic } from "@toonflow/file";
import conf from "@/utils/conf";

const directory = resolve(dirname(conf.path), "chatgpt");
const recordPath = resolve(directory, "connection.json");
const secretName = createHash("sha256").update(directory).digest("hex");
const secretService = "toonflow.chatgpt";
let queue = Promise.resolve();

// ACT: 一个服务进程串行管理凭据；不支持多个进程同时使用同一数据目录。
export function withChatgptStorage<T>(action: () => Promise<T>): Promise<T> {
  const result = queue.then(action);
  queue = result.then(() => {}, () => {});
  return result;
}

async function prepareDirectory() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("ChatGPT 凭据目录不安全");
  if (process.platform !== "win32" && ((info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid()))) {
    throw new Error("ChatGPT 凭据目录必须仅限当前用户访问");
  }
}

async function readCiphertext(): Promise<string | undefined> {
  const info = await lstat(recordPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!info) return;
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("ChatGPT 凭据文件不安全或过大");
  }
  const handle = await open(recordPath, constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NOFOLLOW));
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.size > 1024 * 1024 || (process.platform !== "win32" &&
      ((actual.mode & 0o077) !== 0 || (process.getuid && actual.uid !== process.getuid())))) {
      throw new Error("ChatGPT 凭据文件不安全或过大");
    }
    return await handle.readFile("utf8");
  } finally { await handle.close(); }
}

async function readKey() {
  let value: string | null;
  try { value = await secrets.get({ service: secretService, name: secretName }); }
  catch { throw new Error("系统凭据库不可用，请解锁后重试"); }
  if (value === null) return;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) throw new Error("系统凭据库中的 ChatGPT 密钥无效");
  return key;
}

export async function readChatgptRecord(): Promise<unknown | undefined> {
  await prepareDirectory();
  const ciphertext = await readCiphertext();
  if (ciphertext === undefined) return;
  const key = await readKey();
  if (!key) throw new Error("找不到 ChatGPT 凭据密钥，已保留原凭据文件");
  try {
    const value = JSON.parse(ciphertext);
    if (value.version !== 1 || typeof value.iv !== "string" || typeof value.tag !== "string" || typeof value.data !== "string") throw new Error();
    const iv = Buffer.from(value.iv, "base64");
    const tag = Buffer.from(value.tag, "base64");
    if (iv.length !== 12 || tag.length !== 16) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8"));
  } catch { throw new Error("无法读取 ChatGPT 凭据，已保留原凭据文件"); }
}

export async function writeChatgptRecord(record: unknown): Promise<void> {
  await prepareDirectory();
  const existing = await readCiphertext();
  if (existing !== undefined) await readChatgptRecord();
  let key = await readKey();
  if (!key) {
    if (existing !== undefined) throw new Error("找不到 ChatGPT 凭据密钥，已保留原凭据文件");
    key = randomBytes(32);
    const options = { service: secretService, name: secretName, value: key.toString("base64"), persist: "local" };
    try { await secrets.set(options); }
    catch { throw new Error("无法安全保存 ChatGPT 密钥，请检查系统凭据库"); }
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(record), "utf8"), cipher.final()]);
  await writeAtomic(recordPath, JSON.stringify({ version: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") }), { mode: 0o600 });
}
