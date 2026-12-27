// Gera os vídeos e legendas de teste na pasta temporária. Requer ffmpeg.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const mediaDir = path.join(os.tmpdir(), "megaview-video-tests");
export const media = (name) => path.join(mediaDir, name);

const src = (size, fps, secs) => ["-f", "lavfi", "-i", `testsrc2=s=${size}:r=${fps}:d=${secs}`];
const tone = (secs, hz = 440) => ["-f", "lavfi", "-i", `sine=${hz}:d=${secs}`];
const srt = (text) => `1\n00:00:00,500 --> 00:00:18,000\n${text}\n`;

export async function ensureMedia() {
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(media("filme.srt"), srt("Legenda da pasta: ação, coração, você"));
  fs.writeFileSync(media("solta latin1.srt"), Buffer.from(srt("Legenda solta: ação e emoção"), "latin1"));
  fs.writeFileSync(media("solta.vtt"), "WEBVTT\n\n00:00.500 --> 00:18.000\nLegenda VTT: você\n");
  fs.writeFileSync(media("embutida.srt.txt"), srt("Legenda embutida"));
  fs.writeFileSync(media("quebrado.mp4"), "isto não é um vídeo");
  fs.writeFileSync(
    media("capitulos.txt"),
    ";FFMETADATA1\n" +
      [["Abertura", 0, 6], ["Meio", 6, 14], ["Final", 14, 20]]
        .map(([t, a, b]) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${a}\nEND=${b}\ntitle=${t}\n`)
        .join("")
  );
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  const jobs = {
    "filme.mp4": [...src("1920x1080", 60, 40), ...tone(40), ...x264, "-c:a", "aac"],
    "completo.mkv": [
      ...src("1920x1080", 30, 20), ...tone(20), ...tone(20, 660),
      "-f", "srt", "-i", media("embutida.srt.txt"), "-i", media("capitulos.txt"),
      "-map", "0", "-map", "1", "-map", "2", "-map", "3", "-map_metadata", "4", "-map_chapters", "4",
      "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none", "-pix_fmt", "yuv420p10le",
      "-c:a:0", "ac3", "-c:a:1", "dca", "-strict", "-2", "-c:s", "ass",
      "-metadata:s:a:0", "language=por", "-metadata:s:a:1", "language=eng", "-metadata:s:s:0", "language=eng",
    ],
    "uhd.mkv": [
      ...src("3840x2160", 60, 20), "-c:v", "hevc_nvenc", "-preset", "p1", "-b:v", "60M",
      "-profile:v", "main10", "-pix_fmt", "p010le",
    ],
    // Como um filme: 24 fps e um quadro-chave a cada 2 s (o uhd.mkv é o caso difícil, um a cada 4 s)
    "cinema.mkv": [
      ...src("3840x2160", 24, 20), "-c:v", "hevc_nvenc", "-preset", "p4", "-g", "48", "-b:v", "40M",
      "-profile:v", "main10", "-pix_fmt", "p010le",
    ],
    "longo.mp4": [...src("640x360", 5, 4000), ...x264, "-crf", "40", "-g", "50"],
    // Verde puro com uma faixa vermelha de 5% no topo: confere cor e se a barra do app esconde o vídeo
    "cor.mp4": [
      "-f", "lavfi", "-i", "color=c=0x00C800:s=1920x1080:r=30:d=5",
      "-vf", "drawbox=0:0:1920:54:0xC80000:fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-c:v", "libx264", "-preset", "ultrafast",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    ],
    "hdr.mkv": [
      ...src("1920x1080", 24, 5), "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p10le",
      "-x265-params", "log-level=none:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
      "-colorspace", "bt2020nc", "-color_primaries", "bt2020", "-color_trc", "smpte2084",
    ],
    "celular.m4v": [...src("1280x720", 30, 5), ...x264],
    "gravacao.ts": [...src("1280x720", 30, 5), ...x264],
    "disco2.mpeg": [...src("640x360", 25, 5), "-c:v", "mpeg2video"],
    "antigo.avi": [...src("640x480", 25, 5), "-c:v", "mpeg4", "-c:a", "mp3"],
    "web.webm": [...src("640x360", 30, 5), "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8"],
    "camera.m2ts": [...src("1280x720", 30, 5), ...x264],
    "velho.wmv": [...src("640x360", 25, 5), "-c:v", "wmv2"],
    "flash.flv": [...src("640x360", 25, 5), "-c:v", "flv1"],
    "disco.mpg": [...src("640x360", 25, 5), "-c:v", "mpeg2video"],
    "celular.mov": [...src("1280x720", 30, 5), ...x264],
  };
  await Promise.all(
    Object.entries(jobs)
      .filter(([name]) => !fs.existsSync(media(name)))
      .map(async ([name, args]) => {
        // Nome provisório: uma geração interrompida não deixa um vídeo truncado para trás.
        const partial = media(`parcial-${name}`);
        await run("ffmpeg", ["-v", "error", "-y", ...args, partial]);
        fs.renameSync(partial, media(name));
      })
  );
}

if (process.argv[1]?.endsWith("media.mjs")) await ensureMedia();
