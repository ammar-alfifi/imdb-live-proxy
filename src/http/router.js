// جدول مسارات ثابت: مطابقة بتقسيم المسار فقط (بلا URL parsing ثقيل).
const METHODS = ['GET', 'HEAD'];

function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function createRouter(definitions) {
  const routes = definitions.map((def) => ({
    ...def,
    segments: def.path.split('/').filter(Boolean),
    methods: def.methods ?? METHODS,
  }));

  return function match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean).map(decode);
    let pathMatched = null;
    for (const route of routes) {
      if (route.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const segment = route.segments[i];
        if (segment.startsWith(':')) params[segment.slice(1)] = parts[i];
        else if (segment !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      pathMatched = route;
      const effective = method === 'HEAD' ? 'GET' : method;
      if (!route.methods.includes(effective)) continue;
      return { route, params, methodMismatch: false };
    }
    if (pathMatched) {
      const allow = new Set(pathMatched.methods);
      if (allow.has('GET')) allow.add('HEAD');
      return { route: pathMatched, params: {}, methodMismatch: true, allow: [...allow].join(', ') };
    }
    return null;
  };
}
