// نصوص استعلام IMDb GraphQL — ثوابت، بلا أي بناء نصّي من مدخلات المستخدم.
export const RATING_FIELDS = 'ratingsSummary { aggregateRating voteCount }';

export const SINGLE_RATING_QUERY =
  'query($id: ID!) { title(id: $id) { ratingsSummary { aggregateRating voteCount } } }';

/** استعلام دفعة بأسماء بديلة (aliases)؛ القيم تُمرَّر كمتغيّرات لا كنص. */
export function ratingBatchQuery(count) {
  const params = Array.from({ length: count }, (_, i) => `$id${i}: ID!`).join(', ');
  const fields = Array.from(
    { length: count },
    (_, i) => `t${i}: title(id: $id${i}) { ratingsSummary { aggregateRating voteCount } }`,
  ).join(' ');
  return `query(${params}) { ${fields} }`;
}

export function ratingBatchVariables(ids) {
  const variables = {};
  ids.forEach((id, i) => {
    variables[`id${i}`] = id;
  });
  return variables;
}

export const SERIES_PAGE_QUERY = `query($id: ID!, $after: ID) {
  title(id: $id) {
    ratingsSummary { aggregateRating voteCount }
    episodes {
      episodes(first: 250, after: $after) {
        pageInfo { hasNextPage endCursor }
        edges {
          node {
            id
            series { episodeNumber { seasonNumber episodeNumber } }
            ratingsSummary { aggregateRating voteCount }
          }
        }
      }
    }
  }
}`;
