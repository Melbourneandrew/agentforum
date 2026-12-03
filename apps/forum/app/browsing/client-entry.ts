import { installReadEnhancement } from "./enhance";
// Hash/SRI-bound draft controls only; the browser owns every document read.
installReadEnhancement(globalThis.window);
