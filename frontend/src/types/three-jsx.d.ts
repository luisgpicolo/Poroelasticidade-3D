// Extend JSX.IntrinsicElements with Three.js elements from @react-three/fiber
// Ensures TypeScript recognizes <mesh>, <ambientLight>, etc. in JSX
import type { ThreeElements } from "@react-three/fiber";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface IntrinsicElements extends ThreeElements {}
  }
}
