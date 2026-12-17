import * as THREE from "three";

interface GLTFParserLike {
  json: {
    materials?: Array<{
      extensions?: Record<string, Record<string, unknown>>;
    }>;
  };
  assignTexture: (
    params: Record<string, unknown>,
    slot: string,
    texInfo: unknown,
    colorSpace?: THREE.ColorSpace
  ) => Promise<THREE.Texture | null>;
}

/**
 * Restores KHR_materials_pbrSpecularGlossiness support for GLTFLoader so legacy
 * glTF/GLB assets preserve their diffuse color and glossiness instead of turning chrome.
 */
export class SpecularGlossinessExtension {
  private parser: GLTFParserLike;
  public name = "KHR_materials_pbrSpecularGlossiness";

  constructor(parser: GLTFParserLike) {
    this.parser = parser;
  }

  getMaterialType(materialIndex: number) {
    const def = this.parser.json.materials?.[materialIndex];
    if (!def?.extensions?.[this.name]) return null;
    return THREE.MeshPhysicalMaterial;
  }

  extendMaterialParams(materialIndex: number, params: Record<string, unknown>) {
    const def = this.parser.json.materials?.[materialIndex];
    const ext = def?.extensions?.[this.name];
    if (!ext) return Promise.resolve();

    const pending: Array<Promise<unknown>> = [];
    const diffuse = ext.diffuseFactor as number[] | undefined;
    params.color = new THREE.Color(1, 1, 1);
    params.opacity = 1;

    if (Array.isArray(diffuse)) {
      (params.color as THREE.Color).setRGB(
        diffuse[0] ?? 1,
        diffuse[1] ?? 1,
        diffuse[2] ?? 1,
        THREE.LinearSRGBColorSpace
      );
      params.opacity = diffuse[3] ?? 1;
    }

    if (ext.diffuseTexture !== undefined) {
      pending.push(
        this.parser.assignTexture(params, "map", ext.diffuseTexture, THREE.SRGBColorSpace)
      );
    }

    params.metalness = 0;
    const glossiness = typeof ext.glossinessFactor === "number" ? ext.glossinessFactor : 1;
    params.roughness = 1 - glossiness;

    const specular = Array.isArray(ext.specularFactor) ? (ext.specularFactor as number[]) : [1, 1, 1];
    params.specularColor = new THREE.Color().setRGB(
      specular[0] ?? 1,
      specular[1] ?? 1,
      specular[2] ?? 1,
      THREE.LinearSRGBColorSpace
    );
    params.specularIntensity = Math.max(specular[0] ?? 0, specular[1] ?? 0, specular[2] ?? 0);

    if (ext.specularGlossinessTexture !== undefined) {
      pending.push(
        this.parser.assignTexture(
          params,
          "specularColorMap",
          ext.specularGlossinessTexture,
          THREE.SRGBColorSpace
        )
      );
      pending.push(
        this.parser
          .assignTexture({}, "map", ext.specularGlossinessTexture)
          .then((tex) => {
            const rough = alphaToRoughness(tex);
            if (rough) {
              params.roughnessMap = rough;
              params.roughness = 1;
            }
          })
          .catch(() => {})
      );
    }

    return Promise.all(pending);
  }
}

function alphaToRoughness(texture: THREE.Texture | null): THREE.CanvasTexture | null {
  const image = texture?.image as CanvasImageSource & { width?: number; height?: number };
  if (!image || !image.width || !image.height) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = 255 - d[i + 3];
      d[i] = r;
      d[i + 1] = r;
      d[i + 2] = r;
      d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    const out = new THREE.CanvasTexture(canvas);
    out.colorSpace = THREE.NoColorSpace;
    out.flipY = texture!.flipY;
    out.wrapS = texture!.wrapS;
    out.wrapT = texture!.wrapT;
    out.needsUpdate = true;
    return out;
  } catch {
    return null;
  }
}
