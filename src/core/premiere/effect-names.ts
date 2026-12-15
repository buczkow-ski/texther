// spec: ARCHITECTURE §9 (effectMatchNames & localized param lookup fallback for EN/PL/DE/FR/ES Premiere Pro), PLAN Phase 1
export interface EffectNameEntry {
  matchName: string;
  canonical: string;
  localized: Record<string, string[]>;
}

export const PREMIERE_EFFECT_NAMES: readonly EffectNameEntry[] = [
  {
    matchName: 'AE.ADBE Motion',
    canonical: 'Motion',
    localized: {
      en: ['Motion'],
      pl: ['Ruch'],
      de: ['Bewegung'],
      fr: ['Trajectoire'],
      es: ['Movimiento'],
    },
  },
  {
    matchName: 'AE.ADBE Vector Motion',
    canonical: 'Vector Motion',
    localized: {
      en: ['Vector Motion'],
      pl: ['Ruch wektorowy'],
      de: ['Vektorbewegung'],
      fr: ['Trajectoire vectorielle'],
      es: ['Movimiento de vector'],
    },
  },
  {
    matchName: 'AE.ADBE Opacity',
    canonical: 'Opacity',
    localized: {
      en: ['Opacity'],
      pl: ['Krycie'],
      de: ['Deckkraft'],
      fr: ['Opacité'],
      es: ['Opacidad'],
    },
  },
  {
    matchName: 'AE.ADBE Geometry2',
    canonical: 'Transform',
    localized: {
      en: ['Transform'],
      pl: ['Przekształć', 'Transformacja'],
      de: ['Transformieren'],
      fr: ['Géométrie', 'Transformation'],
      es: ['Transformar'],
    },
  },
  {
    matchName: 'AE.ADBE Gaussian Blur 2',
    canonical: 'Gaussian Blur',
    localized: {
      en: ['Gaussian Blur'],
      pl: ['Rozmycie gaussowskie'],
      de: ['Gaußscher Weichzeichner'],
      fr: ['Flou gaussien'],
      es: ['Desenfoque gaussiano'],
    },
  },
  {
    matchName: 'AE.ADBE Corner Pin',
    canonical: 'Corner Pin',
    localized: {
      en: ['Corner Pin'],
      pl: ['Narożnik', 'Przypięcie narożników'],
      de: ['Eckpunkte verschieben'],
      fr: ['Quatre coins'],
      es: ['Deformación de esquina'],
    },
  },
  {
    matchName: 'AE.ADBE SubspaceStabilizer',
    canonical: 'Warp Stabilizer',
    localized: {
      en: ['Warp Stabilizer'],
      pl: ['Stabilizator wypaczenia'],
      de: ['Verkrümmungsstabilisierung'],
      fr: ['Stabilisation de déformation'],
      es: ['Estabilizador de deformación'],
    },
  },
  {
    matchName: 'AE.ADBE AudVolume',
    canonical: 'Volume',
    localized: {
      en: ['Volume'],
      pl: ['Głośność'],
      de: ['Lautstärke'],
      fr: ['Volume'],
      es: ['Volumen'],
    },
  },
  {
    matchName: 'AE.ADBE TimeRemapping',
    canonical: 'Time Remapping',
    localized: {
      en: ['Time Remapping'],
      pl: ['Mapowanie czasu'],
      de: ['Zeit-Neuzuordnung'],
      fr: ['Remappage temporel'],
      es: ['Reasignación de tiempo'],
    },
  },
  {
    matchName: 'AE.ADBE Drop Shadow',
    canonical: 'Drop Shadow',
    localized: {
      en: ['Drop Shadow'],
      pl: ['Cień'],
      de: ['Schlagschatten'],
      fr: ['Ombre portée'],
      es: ['Sombra paralela'],
    },
  },
  {
    matchName: 'AE.ADBE Lumetri',
    canonical: 'Lumetri Color',
    localized: {
      en: ['Lumetri Color'],
      pl: ['Kolor Lumetri'],
      de: ['Lumetri-Farbe'],
      fr: ['Couleur Lumetri'],
      es: ['Color de Lumetri'],
    },
  },
  {
    matchName: 'AE.ADBE Crop',
    canonical: 'Crop',
    localized: {
      en: ['Crop'],
      pl: ['Kadrowanie'],
      de: ['Zuschneiden'],
      fr: ['Recadrage'],
      es: ['Recortar'],
    },
  },
  {
    matchName: 'AE.ADBE Brightness & Contrast 2',
    canonical: 'Brightness & Contrast',
    localized: {
      en: ['Brightness & Contrast'],
      pl: ['Jasność i kontrast'],
      de: ['Helligkeit und Kontrast'],
      fr: ['Luminosité et contraste'],
      es: ['Brillo y contraste'],
    },
  },
  {
    matchName: 'AE.ADBE Linear Wipe',
    canonical: 'Linear Wipe',
    localized: {
      en: ['Linear Wipe'],
      pl: ['Ścieranie liniowe'],
      de: ['Lineares Wischen'],
      fr: ['Volet linéaire'],
      es: ['Barrido lineal'],
    },
  },
  {
    matchName: 'AE.ADBE Tint',
    canonical: 'Tint',
    localized: {
      en: ['Tint'],
      pl: ['Tinta', 'Odcień'],
      de: ['Farbton'],
      fr: ['Teinte'],
      es: ['Tono'],
    },
  },
  {
    matchName: 'AE.ADBE Mosaic',
    canonical: 'Mosaic',
    localized: {
      en: ['Mosaic'],
      pl: ['Mozaika'],
      de: ['Mosaik'],
      fr: ['Mosaïque'],
      es: ['Mosaico'],
    },
  },
  {
    matchName: 'AE.ADBE Wave Warp',
    canonical: 'Wave Warp',
    localized: {
      en: ['Wave Warp'],
      pl: ['Zniekształcenie falą'],
      de: ['Wellenwelt'],
      fr: ['Onde progressive'],
      es: ['Deformación con onda'],
    },
  },
  {
    matchName: 'AE.ADBE Alpha Glow',
    canonical: 'Alpha Glow',
    localized: {
      en: ['Alpha Glow'],
      pl: ['Blask alfa'],
      de: ['Alpha-Leuchten'],
      fr: ['Lueur alpha'],
      es: ['Resplandor alfa'],
    },
  },
  {
    matchName: 'AE.ADBE Text',
    canonical: 'Text',
    localized: {
      en: ['Text', 'Essential Graphics', 'Graphic Parameters'],
      pl: ['Tekst', 'Podstawowa grafika'],
      de: ['Text', 'Essential Graphics'],
      fr: ['Texte', 'Objets graphiques essentiels'],
      es: ['Texto', 'Gráficos esenciales'],
    },
  },
];

export interface ParamAliasEntry {
  /** Effect matchName this parameter belongs to, or '*' for shared param names. */
  effectMatchName: string;
  /** Canonical param key (e.g. 'position', 'scale', 'anchorPoint', 'level'). */
  canonical: string;
  /** Optional standard Premiere Pro parameter index fallback (used only if alias match fails). */
  fallbackIndex?: number;
  /** Localized display names across EN / PL / DE / FR / ES Premiere Pro. */
  localized: Record<string, string[]>;
}

export const PREMIERE_PARAM_ALIASES: readonly ParamAliasEntry[] = [
  // Motion (AE.ADBE Motion)
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'position',
    fallbackIndex: 0,
    localized: {
      en: ['Position'],
      pl: ['Pozycja'],
      de: ['Position'],
      fr: ['Position'],
      es: ['Posición'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'scale',
    fallbackIndex: 1,
    localized: {
      en: ['Scale'],
      pl: ['Skala'],
      de: ['Skalierung', 'Skalieren'],
      fr: ['Échelle', 'Echelle'],
      es: ['Escala'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'scaleWidth',
    fallbackIndex: 2,
    localized: {
      en: ['Scale Width'],
      pl: ['Szerokość skali'],
      de: ['Skalierungsbreite'],
      fr: ["Largeur d'échelle", "Largeur d'echelle"],
      es: ['Anchura de escala'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'uniformScale',
    fallbackIndex: 3,
    localized: {
      en: ['Uniform Scale'],
      pl: ['Skala jednolita', 'Jednolita skala'],
      de: ['Gleichmäßig skalieren'],
      fr: ['Échelle uniforme', 'Echelle uniforme'],
      es: ['Escala uniforme'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'rotation',
    fallbackIndex: 4,
    localized: {
      en: ['Rotation'],
      pl: ['Obrót'],
      de: ['Drehung'],
      fr: ['Rotation'],
      es: ['Rotación'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Motion',
    canonical: 'anchorPoint',
    fallbackIndex: 5,
    localized: {
      en: ['Anchor Point'],
      pl: ['Punkt zakotwiczenia'],
      de: ['Ankerpunkt'],
      fr: ["Point d'ancrage"],
      es: ['Punto de anclaje'],
    },
  },
  // Opacity (AE.ADBE Opacity)
  {
    effectMatchName: 'AE.ADBE Opacity',
    canonical: 'opacity',
    fallbackIndex: 0,
    localized: {
      en: ['Opacity'],
      pl: ['Krycie'],
      de: ['Deckkraft'],
      fr: ['Opacité'],
      es: ['Opacidad'],
    },
  },
  // Transform (AE.ADBE Geometry2)
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'anchorPoint',
    fallbackIndex: 0,
    localized: {
      en: ['Anchor Point'],
      pl: ['Punkt zakotwiczenia'],
      de: ['Ankerpunkt'],
      fr: ["Point d'ancrage"],
      es: ['Punto de anclaje'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'position',
    fallbackIndex: 1,
    localized: {
      en: ['Position'],
      pl: ['Pozycja'],
      de: ['Position'],
      fr: ['Position'],
      es: ['Posición'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'scale',
    fallbackIndex: 2,
    localized: {
      en: ['Scale', 'Scale Height'],
      pl: ['Skala', 'Wysokość skali'],
      de: ['Skalierung', 'Skalierungshöhe', 'Skalieren'],
      fr: ['Échelle', 'Echelle', "Hauteur d'échelle"],
      es: ['Escala', 'Altura de escala'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'scaleHeight',
    fallbackIndex: 2,
    localized: {
      en: ['Scale Height', 'Scale'],
      pl: ['Wysokość skali', 'Skala'],
      de: ['Skalierungshöhe', 'Skalierung'],
      fr: ["Hauteur d'échelle", 'Échelle'],
      es: ['Altura de escala', 'Escala'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'scaleWidth',
    fallbackIndex: 3,
    localized: {
      en: ['Scale Width'],
      pl: ['Szerokość skali'],
      de: ['Skalierungsbreite'],
      fr: ["Largeur d'échelle"],
      es: ['Anchura de escala'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'skew',
    fallbackIndex: 4,
    localized: {
      en: ['Skew'],
      pl: ['Pochylenie', 'Pochył'],
      de: ['Neigung'],
      fr: ['Inclinaison'],
      es: ['Sesgar', 'Sesgo'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'rotation',
    fallbackIndex: 6,
    localized: {
      en: ['Rotation'],
      pl: ['Obrót'],
      de: ['Drehung'],
      fr: ['Rotation'],
      es: ['Rotación'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'opacity',
    fallbackIndex: 7,
    localized: {
      en: ['Opacity'],
      pl: ['Krycie'],
      de: ['Deckkraft'],
      fr: ['Opacité'],
      es: ['Opacidad'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'useCompShutterAngle',
    fallbackIndex: 8,
    localized: {
      en: ["Use Composition's Shutter Angle"],
      pl: ['Użyj kąta migawki kompozycji'],
      de: ['Verschlusswinkel der Komposition verwenden'],
      fr: ["Utiliser l'angle d'obturation de la composition"],
      es: ['Usar ángulo de obturación de composición'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Geometry2',
    canonical: 'shutterAngle',
    fallbackIndex: 9,
    localized: {
      en: ['Shutter Angle'],
      pl: ['Kąt migawki'],
      de: ['Verschlusswinkel'],
      fr: ["Angle d'obturation"],
      es: ['Ángulo de obturación'],
    },
  },
  // Volume (AE.ADBE AudVolume)
  {
    effectMatchName: 'AE.ADBE AudVolume',
    canonical: 'level',
    fallbackIndex: 0,
    localized: {
      en: ['Level', 'Volume'],
      pl: ['Poziom', 'Głośność'],
      de: ['Pegel', 'Lautstärke'],
      fr: ['Niveau', 'Volume'],
      es: ['Nivel', 'Volumen'],
    },
  },
  // Video effect parameters used by animation recipes
  {
    effectMatchName: 'AE.ADBE Gaussian Blur 2',
    canonical: 'blurriness',
    fallbackIndex: 0,
    localized: {
      en: ['Blurriness'],
      pl: ['Rozmycie'],
      de: ['Unschärfe'],
      fr: ['Flou'],
      es: ['Desenfoque'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Brightness & Contrast 2',
    canonical: 'brightness',
    fallbackIndex: 0,
    localized: {
      en: ['Brightness'],
      pl: ['Jasność'],
      de: ['Helligkeit'],
      fr: ['Luminosité'],
      es: ['Brillo'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Linear Wipe',
    canonical: 'transition completion',
    fallbackIndex: 0,
    localized: {
      en: ['Transition Completion'],
      pl: ['Ukończenie przejścia'],
      de: ['Überblendung'],
      fr: ['Pourcentage de transition'],
      es: ['Finalización de transición'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Linear Wipe',
    canonical: 'wipe angle',
    fallbackIndex: 1,
    localized: {
      en: ['Wipe Angle'],
      pl: ['Kąt ścierania'],
      de: ['Wischwinkel'],
      fr: ['Angle de volet'],
      es: ['Ángulo de barrido'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Crop',
    canonical: 'left',
    fallbackIndex: 0,
    localized: {
      en: ['Left'],
      pl: ['Lewo', 'Z lewej'],
      de: ['Links'],
      fr: ['Gauche'],
      es: ['Izquierda'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Crop',
    canonical: 'top',
    fallbackIndex: 1,
    localized: {
      en: ['Top'],
      pl: ['Góra', 'Od góry'],
      de: ['Oben'],
      fr: ['Haut'],
      es: ['Arriba'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Crop',
    canonical: 'right',
    fallbackIndex: 2,
    localized: {
      en: ['Right'],
      pl: ['Prawo', 'Z prawej'],
      de: ['Rechts'],
      fr: ['Droite'],
      es: ['Derecha'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Crop',
    canonical: 'bottom',
    fallbackIndex: 3,
    localized: {
      en: ['Bottom'],
      pl: ['Dół', 'Od dołu'],
      de: ['Unten'],
      fr: ['Bas'],
      es: ['Abajo'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Tint',
    canonical: 'amount to tint',
    fallbackIndex: 2,
    localized: {
      en: ['Amount to Tint'],
      pl: ['Ilość tinty', 'Stopień tinty'],
      de: ['Farbtonstärke'],
      fr: ['Pourcentage de teinte'],
      es: ['Cantidad de tono'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Mosaic',
    canonical: 'horizontal blocks',
    fallbackIndex: 0,
    localized: {
      en: ['Horizontal Blocks'],
      pl: ['Bloki poziome'],
      de: ['Horizontale Blöcke'],
      fr: ['Blocs horizontaux'],
      es: ['Bloques horizontales'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Mosaic',
    canonical: 'vertical blocks',
    fallbackIndex: 1,
    localized: {
      en: ['Vertical Blocks'],
      pl: ['Bloki pionowe'],
      de: ['Vertikale Blöcke'],
      fr: ['Blocs verticaux'],
      es: ['Bloques verticales'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Wave Warp',
    canonical: 'wave height',
    fallbackIndex: 1,
    localized: {
      en: ['Wave Height'],
      pl: ['Wysokość fali'],
      de: ['Wellenhöhe'],
      fr: ["Hauteur de l'onde"],
      es: ['Altura de onda'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Lumetri',
    canonical: 'exposure',
    localized: {
      en: ['Exposure'],
      pl: ['Ekspozycja'],
      de: ['Belichtung'],
      fr: ['Exposition'],
      es: ['Exposición'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Alpha Glow',
    canonical: 'glow',
    fallbackIndex: 0,
    localized: {
      en: ['Glow'],
      pl: ['Blask'],
      de: ['Leuchten'],
      fr: ['Lueur'],
      es: ['Resplandor'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Drop Shadow',
    canonical: 'opacity',
    fallbackIndex: 1,
    localized: {
      en: ['Opacity'],
      pl: ['Krycie'],
      de: ['Deckkraft'],
      fr: ['Opacité'],
      es: ['Opacidad'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Drop Shadow',
    canonical: 'distance',
    fallbackIndex: 3,
    localized: {
      en: ['Distance'],
      pl: ['Odległość'],
      de: ['Abstand'],
      fr: ['Distance'],
      es: ['Distancia'],
    },
  },
  {
    effectMatchName: 'AE.ADBE Drop Shadow',
    canonical: 'softness',
    fallbackIndex: 4,
    localized: {
      en: ['Softness'],
      pl: ['Miękkość'],
      de: ['Weichheit'],
      fr: ['Lissage'],
      es: ['Suavidad'],
    },
  },
];

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveEffectMatchName(matchNameOrDisplayName: string): string | null {
  const needle = normalizeName(matchNameOrDisplayName);
  if (!needle) return null;
  for (const entry of PREMIERE_EFFECT_NAMES) {
    if (normalizeName(entry.matchName) === needle || normalizeName(entry.canonical) === needle) {
      return entry.matchName;
    }
    for (const names of Object.values(entry.localized)) {
      if (names.some((n) => normalizeName(n) === needle)) {
        return entry.matchName;
      }
    }
  }
  return null;
}

export function getEffectLocalizedNames(matchNameOrCanonical: string): string[] {
  const resolved = resolveEffectMatchName(matchNameOrCanonical) ?? matchNameOrCanonical;
  const entry = PREMIERE_EFFECT_NAMES.find(
    (e) => normalizeName(e.matchName) === normalizeName(resolved),
  );
  if (!entry) return [matchNameOrCanonical];
  const out = new Set<string>([entry.canonical]);
  for (const names of Object.values(entry.localized)) {
    for (const n of names) out.add(n);
  }
  return [...out];
}

export function isMotionComponent(matchName: string, displayName: string): boolean {
  return (
    resolveEffectMatchName(matchName) === 'AE.ADBE Motion' ||
    resolveEffectMatchName(displayName) === 'AE.ADBE Motion'
  );
}

export function isVectorMotionComponent(matchName: string, displayName: string): boolean {
  return (
    resolveEffectMatchName(matchName) === 'AE.ADBE Vector Motion' ||
    resolveEffectMatchName(displayName) === 'AE.ADBE Vector Motion'
  );
}

export function isOpacityComponent(matchName: string, displayName: string): boolean {
  return (
    resolveEffectMatchName(matchName) === 'AE.ADBE Opacity' ||
    resolveEffectMatchName(displayName) === 'AE.ADBE Opacity'
  );
}

export function isTransformComponent(matchName: string, displayName: string): boolean {
  return (
    resolveEffectMatchName(matchName) === 'AE.ADBE Geometry2' ||
    resolveEffectMatchName(displayName) === 'AE.ADBE Geometry2'
  );
}

export function isVolumeComponent(matchName: string, displayName: string): boolean {
  return (
    resolveEffectMatchName(matchName) === 'AE.ADBE AudVolume' ||
    resolveEffectMatchName(displayName) === 'AE.ADBE AudVolume'
  );
}

export interface ComponentLike<P extends { index: number; displayName: string } = { index: number; displayName: string }> {
  index: number;
  matchName: string;
  displayName: string;
  params: readonly P[];
}

/**
 * Finds a clip component by Premiere matchName, canonical name, or localized display name (EN/PL/DE/FR/ES).
 */
export function findComponentByEffect<
  P extends { index: number; displayName: string },
  C extends ComponentLike<P>,
>(components: readonly C[] | undefined, matchNameOrDisplayName: string): C | undefined {
  if (!components || components.length === 0) return undefined;
  const targetMatch = resolveEffectMatchName(matchNameOrDisplayName);
  const needle = normalizeName(matchNameOrDisplayName);

  // 1. Exact matchName match
  const exactMatch = components.find(
    (c) =>
      normalizeName(c.matchName) === needle ||
      (targetMatch !== null && normalizeName(c.matchName) === normalizeName(targetMatch)),
  );
  if (exactMatch) return exactMatch;

  // 2. Resolved matchName via localized display name
  if (targetMatch) {
    const byLocalized = components.find(
      (c) =>
        resolveEffectMatchName(c.matchName) === targetMatch ||
        resolveEffectMatchName(c.displayName) === targetMatch,
    );
    if (byLocalized) return byLocalized;
  }

  // 3. Direct displayName match
  return components.find((c) => normalizeName(c.displayName) === needle);
}

/**
 * Resolves a parameter inside a Premiere component using localized EN/PL/DE/FR/ES aliases first,
 * falling back to known standard Premiere Pro parameter index when available.
 */
export function findLocalizedParam<P extends { index: number; displayName: string }>(
  component: { matchName: string; displayName: string; params: readonly P[] },
  canonicalOrEnglishName: string,
): P | undefined {
  const needle = normalizeName(canonicalOrEnglishName);
  if (!needle || component.params.length === 0) return undefined;

  const compEffect =
    resolveEffectMatchName(component.matchName) ??
    resolveEffectMatchName(component.displayName) ??
    component.matchName;

  // Locate alias entry matching (component effect, param canonical/english alias)
  const matchingEntries = PREMIERE_PARAM_ALIASES.filter((entry) => {
    const effectMatches =
      normalizeName(entry.effectMatchName) === normalizeName(compEffect) ||
      (compEffect === 'AE.ADBE Vector Motion' && entry.effectMatchName === 'AE.ADBE Motion');
    if (!effectMatches) return false;
    if (normalizeName(entry.canonical) === needle) return true;
    return Object.values(entry.localized).some((names) => names.some((n) => normalizeName(n) === needle));
  });

  // Collect all accepted localized display names
  const accepted = new Set<string>([needle]);
  for (const entry of matchingEntries) {
    accepted.add(normalizeName(entry.canonical));
    for (const names of Object.values(entry.localized)) {
      for (const n of names) accepted.add(normalizeName(n));
    }
  }

  // 1. Exact localized displayName match
  const exact = component.params.find((p) => accepted.has(normalizeName(p.displayName)));
  if (exact) return exact;

  // 2. Fallback to standard Premiere index ONLY if the alias entry specifies one and it's in range
  for (const entry of matchingEntries) {
    if (entry.fallbackIndex !== undefined) {
      const byIndex = component.params.find((p) => p.index === entry.fallbackIndex);
      if (byIndex) return byIndex;
    }
  }

  return undefined;
}
