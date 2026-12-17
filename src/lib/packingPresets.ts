import type { ChannelId, ChannelMapping, PackingPresetId, PackingPresetInfo } from "../types/megaview";

export const PACKING_PRESETS: Record<PackingPresetId, PackingPresetInfo> = {
  separate: {
    id: "separate",
    label: "Standard RGBA",
    badge: "RGBA",
    description: "Canais RGBA padrão sem empacotamento específico",
    mapping: { ao: "r", roughness: "g", metalness: "b", invertRoughness: false },
    labels: { r: "Red", g: "Green", b: "Blue", a: "Alpha" },
  },
  unreal_orm: {
    id: "unreal_orm",
    label: "Unreal ORM",
    badge: "ORM (Unreal)",
    description: "R: Ambient Occlusion · G: Roughness · B: Metalness",
    mapping: { ao: "r", roughness: "g", metalness: "b", invertRoughness: false },
    labels: { r: "AO", g: "Roughness", b: "Metalness", a: "Alpha" },
  },
  arm: {
    id: "arm",
    label: "ARM (AO / Rough / Metal)",
    badge: "ARM",
    description: "R: Ambient Occlusion · G: Roughness · B: Metalness",
    mapping: { ao: "r", roughness: "g", metalness: "b", invertRoughness: false },
    labels: { r: "AO", g: "Roughness", b: "Metalness", a: "Alpha" },
  },
  rma: {
    id: "rma",
    label: "RMA (Rough / Metal / AO)",
    badge: "RMA",
    description: "R: Roughness · G: Metalness · B: Ambient Occlusion",
    mapping: { ao: "b", roughness: "r", metalness: "g", invertRoughness: false },
    labels: { r: "Roughness", g: "Metalness", b: "AO", a: "Alpha" },
  },
  mrao: {
    id: "mrao",
    label: "MRAO (Metal / Rough / AO)",
    badge: "MRAO",
    description: "R: Metalness · G: Roughness · B: Ambient Occlusion",
    mapping: { ao: "b", roughness: "g", metalness: "r", invertRoughness: false },
    labels: { r: "Metalness", g: "Roughness", b: "AO", a: "Alpha" },
  },
  gltf_mr: {
    id: "gltf_mr",
    label: "glTF MetallicRoughness",
    badge: "glTF MR",
    description: "G: Roughness · B: Metalness (sem AO embutido no canal R)",
    mapping: { ao: "none", roughness: "g", metalness: "b", invertRoughness: false },
    labels: { r: "Unused", g: "Roughness", b: "Metalness", a: "Alpha" },
  },
  unity_mask: {
    id: "unity_mask",
    label: "Unity HDRP Mask Map",
    badge: "Unity Mask",
    description: "R: Metalness · G: AO · B: Detail · A: Smoothness (invertida)",
    mapping: { ao: "g", roughness: "a", metalness: "r", invertRoughness: true },
    labels: { r: "Metalness", g: "AO", b: "Detail Mask", a: "Smoothness" },
  },
  custom: {
    id: "custom",
    label: "Custom Mapping",
    badge: "Custom",
    description: "Mapeamento manual por canal",
    mapping: { ao: "r", roughness: "g", metalness: "b", invertRoughness: false },
    labels: { r: "Red", g: "Green", b: "Blue", a: "Alpha" },
  },
};

export const PACKING_PRESET_LIST: PackingPresetInfo[] = [
  PACKING_PRESETS.separate,
  PACKING_PRESETS.unreal_orm,
  PACKING_PRESETS.arm,
  PACKING_PRESETS.rma,
  PACKING_PRESETS.mrao,
  PACKING_PRESETS.gltf_mr,
  PACKING_PRESETS.unity_mask,
  PACKING_PRESETS.custom,
];

const NOISE_TAIL_RE =
  /^(1k|2k|4k|8k|16k|10\d\d|bc\d|dxt\d|srgb|linear|raw|v\d+|0\d+|dx|gl|directx|opengl|copy|final)$/;

const NON_PACKED_SUFFIX_TOKENS = new Set([
  "basecolor",
  "albedo",
  "diffuse",
  "normal",
  "nrm",
  "nor",
  "emissive",
  "opacity",
  "alpha",
]);

export function tokenizeTextureStem(name: string): string[] {
  const base = (name.split(/[\\/]/).pop() || name).replace(/\.[^.]+$/, "");
  const splitCamel = base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const tokens = splitCamel
    .split(/[-_.\s]+/)
    .map((t) => t.toLowerCase().trim())
    .filter(Boolean);

  while (tokens.length > 1 && NOISE_TAIL_RE.test(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  return tokens;
}

function isAoTok(t: string): boolean {
  return t === "ao" || t === "o" || t === "occ" || t === "occlusion" || t === "ambientocclusion";
}

function isRoughTok(t: string): boolean {
  return t === "r" || t === "rough" || t === "roughness" || t === "rgh";
}

function isMetalTok(t: string): boolean {
  return t === "m" || t === "metal" || t === "metallic" || t === "metalness";
}

export function detectPackingPresetFromName(name: string): PackingPresetId {
  const tokens = tokenizeTextureStem(name);
  if (tokens.length === 0) return "separate";

  const last = tokens[tokens.length - 1];
  const prev = tokens.length >= 2 ? tokens[tokens.length - 2] : "";
  const prev2 = tokens.length >= 3 ? tokens[tokens.length - 3] : "";

  // Explicit non-packed single-map suffixes take precedence (e.g. T_Character_Arm_BaseColor)
  if (NON_PACKED_SUFFIX_TOKENS.has(last)) return "separate";
  if ((prev === "base" && last === "color") || (prev === "normal" && last === "map")) {
    return "separate";
  }

  // Adjacent multi-token suffixes (3 tokens)
  if (tokens.length >= 3) {
    if (isAoTok(prev2) && isRoughTok(prev) && isMetalTok(last)) return "unreal_orm";
    if (isRoughTok(prev2) && isMetalTok(prev) && isAoTok(last)) return "rma";
    if (isMetalTok(prev2) && isRoughTok(prev) && isAoTok(last)) return "mrao";
  }

  // Adjacent multi-token pairs anywhere or at suffix
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    if (i < tokens.length - 2) {
      const c = tokens[i + 2];
      if ((a === "ao" || a === "occlusion") && (b === "rough" || b === "roughness") && (c === "metal" || c === "metallic" || c === "metalness")) {
        return "unreal_orm";
      }
      if ((a === "rough" || a === "roughness") && (b === "metal" || b === "metallic" || b === "metalness") && (c === "ao" || c === "occlusion")) {
        return "rma";
      }
      if ((a === "metal" || a === "metallic" || a === "metalness") && (b === "rough" || b === "roughness") && (c === "ao" || c === "occlusion")) {
        return "mrao";
      }
    }
    if ((a === "mask" && b === "map") || (a === "hdrp" && b === "mask")) {
      return "unity_mask";
    }
    if (
      (a === "metallic" && b === "roughness") ||
      (a === "metal" && b === "rough") ||
      (a === "roughness" && b === "metallic") ||
      (a === "pbr" && b === "mask")
    ) {
      return a === "pbr" ? "unreal_orm" : "gltf_mr";
    }
  }

  // Single-token combined signatures
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (
      t === "orm" ||
      t === "aorm" ||
      t === "ormh" ||
      t === "ormt" ||
      t === "orma" ||
      t === "occlusionroughnessmetallic" ||
      t === "occlusionroughnessmetalness" ||
      t === "occlroughmetal" ||
      t === "aoroughmetal" ||
      t === "aoroughnessmetallic" ||
      t === "packed" ||
      t === "pbrmask"
    ) {
      return "unreal_orm";
    }
    if (t === "rma" || t === "rmao" || t === "roughmetalao" || t === "roughnessmetallicambientocclusion" || t === "roughnessmetallicao") {
      return "rma";
    }
    if (t === "mrao" || t === "mra" || t === "mro" || t === "metalroughao" || t === "metallicroughnessambientocclusion" || t === "metallicroughnessao") {
      return "mrao";
    }
    if (
      t === "metallicroughness" ||
      t === "metalnessroughness" ||
      t === "metalrough" ||
      t === "roughnessmetallic" ||
      t === "roughnessmetalness" ||
      t === "roughmetal"
    ) {
      return "gltf_mr";
    }
    if (t === "maskmap" || t === "hdrpmask" || t === "mods" || t === "msao") {
      return "unity_mask";
    }
  }

  // Ambiguous short tokens matched ONLY as suffix
  if (last === "comp") return "unreal_orm";
  if (last === "arm" || last === "armo" || last === "armt") return "arm";
  if (last === "mr") return "gltf_mr";
  if (last === "mask" && prev !== "alpha" && prev !== "opacity") return "unity_mask";

  return "separate";
}

export function channelIndex(ch: ChannelId): number {
  switch (ch) {
    case "r":
      return 0;
    case "g":
      return 1;
    case "b":
      return 2;
    case "a":
      return 3;
  }
}

export function mappingToCustomLabels(mapping: ChannelMapping): Record<ChannelId, string> {
  const labels: Record<ChannelId, string> = {
    r: "Red",
    g: "Green",
    b: "Blue",
    a: "Alpha",
  };
  if (mapping.ao !== "none") labels[mapping.ao] = "AO";
  if (mapping.roughness !== "none") {
    labels[mapping.roughness] = mapping.invertRoughness ? "Smoothness" : "Roughness";
  }
  if (mapping.metalness !== "none") labels[mapping.metalness] = "Metalness";
  return labels;
}
