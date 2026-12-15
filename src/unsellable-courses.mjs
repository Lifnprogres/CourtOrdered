// Exact course IDs taken off sale. Match is equality only.
// Categories come from src/catalog.json. IDs are the published rows for those
// categories. Planned regulated stubs stay on their existing not-offered path.

export const withdrawnCourseFamilies = {
  'dui-awareness': [
    'course-dui-awareness-4h',
    'course-dui-awareness-8h',
    'course-dui-awareness-12h',
    'course-dui-awareness-16h',
  ],
  'dv-awareness': [
    'course-dv-awareness-4h',
    'course-dv-awareness-8h',
    'course-dv-awareness-12h',
    'course-dv-awareness-16h',
    'course-dv-awareness-24h',
  ],
  'substance-education': [
    'course-substance-education-4h',
    'course-substance-education-8h',
    'course-substance-education-12h',
    'course-substance-education-16h',
    'course-substance-education-24h',
    'course-substance-education-30h',
    'course-substance-education-60h',
  ],
  'parenting-education': [
    'course-parenting-education-4h',
    'course-parenting-education-6h',
    'course-parenting-education-8h',
    'course-parenting-education-12h',
    'course-parenting-education-16h',
    'course-parenting-education-24h',
  ],
  coparenting: [
    'course-coparenting-8h',
    'course-coparenting-10h',
    'course-coparenting-12h',
    'course-coparenting-16h',
  ],
  'coparenting-skills': [
    'course-coparenting-skills-2h',
    'course-coparenting-skills-4h',
    'course-coparenting-skills-6h',
  ],
  'high-conflict-coparenting': [
    'course-high-conflict-coparenting-6h',
    'course-high-conflict-coparenting-8h',
    'course-high-conflict-coparenting-12h',
    'course-high-conflict-coparenting-16h',
  ],
  'alcohol-awareness': [
    'course-alcohol-awareness-2h',
    'course-alcohol-awareness-4h',
    'course-alcohol-awareness-8h',
    'course-alcohol-awareness-12h',
    'course-alcohol-awareness-16h',
    'course-alcohol-awareness-24h',
  ],
  'thc-awareness': [
    'course-thc-awareness-2h',
    'course-thc-awareness-4h',
    'course-thc-awareness-8h',
    'course-thc-awareness-12h',
    'course-thc-awareness-16h',
    'course-thc-awareness-24h',
  ],
  'minor-possession-awareness': [
    'course-minor-possession-awareness-2h',
    'course-minor-possession-awareness-4h',
    'course-minor-possession-awareness-8h',
  ],
  'vaping-tobacco': [
    'course-vaping-tobacco-2h',
    'course-vaping-tobacco-4h',
  ],
  'road-safety': [
    'course-road-safety-4h',
    'course-road-safety-6h',
    'course-road-safety-8h',
    'course-road-safety-12h',
  ],
};

const ids = Object.values(withdrawnCourseFamilies).flat();

export const withdrawnCourseIds = new Set(ids);

export function isWithdrawnCourse(id) {
  return typeof id === 'string' && withdrawnCourseIds.has(id);
}
