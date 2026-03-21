// Extend JSX.IntrinsicElements with Three.js elements from @react-three/fiber
// This is needed because R3F v8 with React 19 doesn't auto-register types
import type { ThreeElements } from "@react-three/fiber";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements extends ThreeElements {}
  }
}
