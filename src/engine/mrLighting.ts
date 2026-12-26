import * as THREE from 'three';
import { XREstimatedLight } from 'three/addons/webxr/XREstimatedLight.js';

export interface MrLightRig {
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
}

export function sessionHasLightEstimation(session: XRSession | null | undefined): boolean {
  const features = (session as XRSession & { enabledFeatures?: readonly string[] } | null)
    ?.enabledFeatures;
  return !!features && features.includes('light-estimation');
}

export function blendLightIntensity(
  base: number,
  estimated: number,
  blend: number,
  min: number,
  max: number
): number {
  return THREE.MathUtils.clamp(THREE.MathUtils.lerp(base, estimated, blend), min, max);
}

export class MrEstimatedLighting {
  private estimated: XREstimatedLight | null = null;
  private active = false;
  private readonly baseKeyIntensity: number;
  private readonly baseKeyColor: THREE.Color;
  private readonly baseHemiIntensity: number;
  public blend = 0.5;
  public minKeyIntensity = 1.2;
  public maxKeyIntensity = 3.2;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly rig: MrLightRig
  ) {
    this.baseKeyIntensity = rig.keyLight.intensity;
    this.baseKeyColor = rig.keyLight.color.clone();
    this.baseHemiIntensity = rig.hemiLight.intensity;
  }

  public start(session: XRSession): void {
    if (!sessionHasLightEstimation(session)) return;
    this.estimated = new XREstimatedLight(this.renderer, false);
    this.estimated.addEventListener('estimationstart', () => {
      this.active = true;
      if (this.estimated) this.scene.add(this.estimated);
    });
    this.estimated.addEventListener('estimationend', () => this.stop());
  }

  public update(): void {
    const estimated = this.estimated;
    if (!this.active || !estimated) return;
    const directional = estimated.directionalLight;
    const blend = this.blend;
    this.rig.keyLight.intensity = blendLightIntensity(
      this.baseKeyIntensity,
      directional.intensity,
      blend,
      this.minKeyIntensity,
      this.maxKeyIntensity
    );
    this.rig.keyLight.color.copy(this.baseKeyColor).lerp(directional.color, blend * 0.6);
    this.rig.keyLight.position.lerp(directional.position, blend);

    const coefficients = estimated.lightProbe.sh.coefficients;
    const ambient = (coefficients[0].x + coefficients[0].y + coefficients[0].z) / 3;
    if (Number.isFinite(ambient) && ambient > 0) {
      this.rig.hemiLight.intensity = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(this.baseHemiIntensity, ambient * 0.8, blend),
        0.5,
        1.6
      );
    }
  }

  public stop(): void {
    this.active = false;
    if (this.estimated) {
      this.scene.remove(this.estimated);
      this.estimated.dispose();
      this.estimated = null;
    }
    this.rig.keyLight.intensity = this.baseKeyIntensity;
    this.rig.keyLight.color.copy(this.baseKeyColor);
    this.rig.hemiLight.intensity = this.baseHemiIntensity;
  }
}
