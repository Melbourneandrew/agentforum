import { installReadEnhancement } from "./enhance";
// Hash/SRI-bound draft controls and trusted local-time text; all document reads stay native.
installReadEnhancement(globalThis.window);
