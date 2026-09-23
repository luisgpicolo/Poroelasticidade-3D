import React from "react";
import { AbsoluteFill, Composition, Sequence } from "remotion";
import { loadFont as loadSans } from "@remotion/google-fonts/SpaceGrotesk";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";
import { color, FPS, TOTAL_FRAMES } from "./theme";
import { SCENES, type SceneKey } from "./timeline";
import { Progress } from "./ui";
import { scenes } from "./scenes";

loadSans("normal", { weights: ["400", "500", "600", "700"], subsets: ["latin"] });
loadMono("normal", { weights: ["400", "500", "700"], subsets: ["latin"] });

type Format = "16x9" | "1x1";
const KEYS = Object.keys(SCENES) as SceneKey[];

/** Filme completo: cada cena entra numa Sequence na janela definida em timeline.ts. */
const Film: React.FC<{ format: Format }> = ({ format }) => (
  <AbsoluteFill style={{ background: color.bg }}>
    {KEYS.map((key) => {
      const { from, dur } = SCENES[key];
      const C = format === "16x9" ? scenes[key].Scene16x9 : scenes[key].Scene1x1;
      return (
        <Sequence key={key} from={from} durationInFrames={dur} name={key}>
          <C />
        </Sequence>
      );
    })}
    <Progress />
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <>
    <Composition
      id="Poro3D-16x9"
      component={Film}
      defaultProps={{ format: "16x9" as Format }}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
    />
    <Composition
      id="Poro3D-1x1"
      component={Film}
      defaultProps={{ format: "1x1" as Format }}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1080}
      height={1080}
    />
    {KEYS.map((key) => (
      <React.Fragment key={key}>
        <Composition id={`${key}-16x9`} component={scenes[key].Scene16x9} durationInFrames={SCENES[key].dur} fps={FPS} width={1920} height={1080} />
        <Composition id={`${key}-1x1`} component={scenes[key].Scene1x1} durationInFrames={SCENES[key].dur} fps={FPS} width={1080} height={1080} />
      </React.Fragment>
    ))}
  </>
);
