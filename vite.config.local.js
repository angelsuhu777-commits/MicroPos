import { mergeConfig } from "vite";
import baseConfig from "./vite.config.js";

export default mergeConfig(baseConfig, {
  server: {
    host: "0.0.0.0",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: false
      }
    }
  }
});
