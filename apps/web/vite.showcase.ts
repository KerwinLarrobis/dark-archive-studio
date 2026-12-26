import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
// The post-build script copies only the 41 hash-verified showcase files.
export default defineConfig({
 plugins:[react()],publicDir:false,base:"./",
 build:{emptyOutDir:true,outDir:"../../artifacts/showcase-shell",rollupOptions:{input:"showcase.html"}}
});

