// Dipakai oleh Remotion CLI (`npm run studio` / `npm run preview`).
// Render produksi lewat pipeline memakai @remotion/renderer langsung (lihat src/pipeline/render.ts).
import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
Config.setColorSpace("bt709");
