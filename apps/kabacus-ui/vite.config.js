// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { catalogs } from "./catalogs";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
const appVersion = process.env.KABACUS_VERSION || JSON.parse(readFileSync("package.json", "utf8")).version;
const tokens = JSON.parse(readFileSync(new URL("../../design/tokens.json", import.meta.url), "utf8"));
const phone = Number(tokens.breakpoint.phone.value), desktop = Number(tokens.breakpoint.desktop.value);
function webDeployment(path) {
  if (!path) return null;
  const profile = JSON.parse(readFileSync(path, "utf8"));
  const { server, name, logo = "", accent = "" } = profile;
  const origin = new URL(server).origin;
  if (!origin.startsWith("https://") || (server !== origin && server !== origin + "/"))
    throw new Error("The deployment server must be an HTTPS origin");
  if (typeof name !== "string" || !name.trim() || /\p{Cc}/u.test(name))
    throw new Error("The deployment needs a display name");
  if (logo !== "") {
    const match = typeof logo === "string" && /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
    const image = match && Buffer.from(match[1], "base64");
    if (!image || image.toString("base64") !== match[1] || image.length < 24
      || !image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      || image.toString("ascii", 12, 16) !== "IHDR")
      throw new Error("The deployment logo must be a PNG data URL");
  }
  if (typeof accent !== "string" || (accent && !/^#[\da-f]{6}$/i.test(accent)))
    throw new Error("The deployment accent must be a #RRGGBB color");
  if (Object.keys(profile).some(key => !["server", "name", "logo", "accent"].includes(key)))
    throw new Error("Unknown deployment setting");
  return { server: origin, name, logo, accent };
}
function breakpoints() {
  return { name: "kabacus-breakpoints", enforce: "pre", transform(source, id) {
    if (!id.endsWith(".css")) return;
    return source.replaceAll("(--phone)", `(width < ${phone}px)`)
      .replaceAll("(--tablet)", `(${phone}px <= width < ${desktop}px)`)
      .replaceAll("(--compact)", `(width < ${desktop}px)`)
      .replaceAll("(--desktop)", `(width >= ${desktop}px)`);
  } };
}
function pwa(deployment) {
 return {name:"kabacus-pwa",apply:"build",closeBundle(){
  const root="dist";
  for(const font of ["inter"]){writeFileSync(join(root,`${font}-LICENSE.txt`),readFileSync(`node_modules/@fontsource/${font}/LICENSE`));}
  if (deployment) {
    const manifestPath = join(root, "manifest.webmanifest");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.name = manifest.short_name = deployment.name;
    if (deployment.accent) manifest.theme_color = deployment.accent;
    delete manifest.description;
    delete manifest.file_handlers;
    if (deployment.logo) {
      const image = Buffer.from(deployment.logo.split(",")[1], "base64");
      const sizes = `${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`;
      const src = "assets/deployment-logo.png";
      writeFileSync(join(root, src), image);
      manifest.icons = [{ src, sizes, type: "image/png" }];
    }
    writeFileSync(manifestPath, JSON.stringify(manifest));
  }
  function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]);}
  const assets=files(root).filter(path=>!path.endsWith("sw.js")).map(path=>relative(root,path));
  const version=createHash("sha256").update(Buffer.concat(assets.map(path=>readFileSync(join(root,path))))).digest("hex").slice(0,16);
  const source=readFileSync("sw-source.js","utf8").replace("__KABACUS_ASSETS__",JSON.stringify(assets)).replace("__KABACUS_VERSION__",JSON.stringify(version));
  writeFileSync(join(root,"sw.js"),source);
 }};
}
export default defineConfig(({ command }) => {
  const deployment = webDeployment(process.env.KABACUS_DEPLOYMENT_FILE);
  return {
    base: command === "build" ? "./" : "/app/",
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __WEB_DEPLOYMENT__: JSON.stringify(deployment),
    },
    plugins: [breakpoints(), react(), catalogs(), pwa(deployment)],
    server: { port: 5173, strictPort: true },
    test: { include: ["src/**/*.test.js"] },
  };
});
