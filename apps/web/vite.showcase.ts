import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
// Media must be rights-cleared separately. Never copy Studio's public directory.
export default defineConfig({
 plugins:[react()],publicDir:false,base:"./",
 build:{emptyOutDir:true,outDir:"../../artifacts/showcase-shell",rollupOptions:{input:"showcase.html"}}
});

