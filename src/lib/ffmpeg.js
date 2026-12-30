import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { enqueueHeavy } from "../helper.js";

export const execFileAsync = promisify(execFile);
export const ffmpegPath = ffmpegInstaller.path || "ffmpeg";

export const runFfmpeg = (args, options) => enqueueHeavy(() => execFileAsync(ffmpegPath, args, options));
