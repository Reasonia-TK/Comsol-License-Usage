const FEATURE_HEADER =
  /^Users of\s+([^:]+):\s+\(Total of\s+(\d+)\s+licenses?\s+issued;\s+Total of\s+(\d+)\s+licenses?\s+in use\)/i;

const USER_LINE =
  /^(\S+)\s+(\S+)\s+(\S+)\s+\(([^)]+)\)\s+\(([^)]+)\),\s+start\s+(.+)$/i;

/**
 * Parse FlexNet lmstat output into a compact usage snapshot.
 *
 * @param {string} output
 * @param {{ capturedAt?: string, featurePattern?: RegExp }} [options]
 */
export function parseLmstatOutput(output, options = {}) {
  const capturedAt = options.capturedAt ?? new Date().toISOString();
  const featurePattern = options.featurePattern ?? null;
  const lines = String(output ?? "").split(/\r?\n/);
  /** @type {Array<{name: string, total: number, used: number, users: Array<object>}>} */
  const features = [];
  let current = null;
  let sawFeatureHeader = false;

  for (const line of lines) {
    const header = line.match(FEATURE_HEADER);
    if (header) {
      sawFeatureHeader = true;
      const feature = {
        name: header[1].trim(),
        total: Number(header[2]),
        used: Number(header[3]),
        users: [],
      };
      current = featurePattern && !featurePattern.test(feature.name) ? null : feature;
      if (current) {
        features.push(current);
      }
      continue;
    }

    if (!current) {
      continue;
    }

    const user = parseUserLine(line);
    if (user) {
      current.users.push(user);
    }
  }

  const totals = features.reduce(
    (acc, feature) => {
      acc.featureCount += 1;
      acc.issued += feature.total;
      acc.inUse += feature.used;
      return acc;
    },
    { featureCount: 0, issued: 0, inUse: 0 },
  );

  const errors = [];
  if (!sawFeatureHeader) {
    errors.push(`No FlexNet feature usage blocks were found in lmstat output. ${summarizeOutput(output)}`);
  }

  return {
    ok: errors.length === 0,
    capturedAt,
    totals,
    features,
    errors,
  };
}

function summarizeOutput(output) {
  const lines = String(output ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6);

  if (lines.length === 0) {
    return "lmstat output was empty.";
  }

  const excerpt = lines.join(" | ");
  return `Output excerpt: ${excerpt.slice(0, 700)}`;
}

function parseUserLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('"') || /^floating license$/i.test(trimmed)) {
    return null;
  }

  const match = trimmed.match(USER_LINE);
  if (!match) {
    return null;
  }

  return {
    user: match[1],
    host: match[2],
    display: match[3],
    version: match[4],
    serverHandle: match[5],
    start: match[6],
    raw: trimmed,
  };
}
