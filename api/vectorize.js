import fs from "fs";
import path from "path";
import { promisify } from "util";
import formidable from "formidable";
import potrace from "potrace";
import sharp from "sharp";
import { optimize as svgoOptimize } from "svgo";

const trace = promisify(potrace.trace);
const posterize = promisify(potrace.posterize);

export const config = {
  api: { bodyParser: false }
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const form = formidable({ multiples: false, uploadDir: "/tmp", keepExtensions: true });

  form.parse(req, async (err, fields, files) => {
    if (err) {
      res.status(500).json({ error: "Upload failed", details: err.message });
      return;
    }

    const file = files.image;
    if (!file) {
      res.status(400).json({ error: "No image uploaded" });
      return;
    }

    const imgPath = file.filepath;
    const mode = fields.mode || "color"; // bw | color
    const steps = Number(fields.steps || 8);
    const palette = Number(fields.palette || 12);
    const optimize = fields.optimize === "true";
    const output = fields.output || "svg"; // svg | png
    const background = fields.background || "transparent";

    try {
      // Pré-processar imagem com sharp (reduzir paleta de cores)
      let buffer = await sharp(imgPath)
        .resize(800, 800, { fit: "inside" }) // limitar tamanho
        .toFormat("png")
        .toBuffer();

      let svg;
      if (mode === "bw") {
        svg = await trace(buffer, { background });
      } else {
        svg = await posterize(buffer, {
          steps: steps,
          background,
          color: "auto"
        });
      }

      // Otimizar SVG
      if (optimize) {
        const optimized = svgoOptimize(svg, { multipass: true });
        svg = optimized.data;
      }

      // Se output for PNG, renderiza
      if (output === "png") {
        const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
        res.setHeader("Content-Type", "image/png");
        res.send(pngBuffer);
        return;
      }

      // Extrair cores aproximadas
      const colorsUsed = [...svg.matchAll(/fill="(#[0-9A-Fa-f]{3,6})"/g)].map(m => m[1]);

      res.setHeader("Content-Type", "application/json");
      res.status(200).json({
        svg,
        mode,
        steps,
        palette,
        colorsUsed: [...new Set(colorsUsed)],
        paths: (svg.match(/<path/g) || []).length
      });
    } catch (e) {
      console.error("Vectorization error:", e);
      res.status(500).json({
        error: "Vectorization failed",
        details: e.message,
        svg: `<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'>
                <rect width='200' height='200' fill='red'/>
                <text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' fill='white'>Mock</text>
              </svg>`
      });
    } finally {
      try { fs.unlinkSync(imgPath); } catch {}
    }
  });
}
