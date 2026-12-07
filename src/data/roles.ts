import type { RoleId } from '../types/game';

export interface RoleMeta {
  id: RoleId;
  name: string;
  faction: 'mafia' | 'town';
  factionLabel: string;
  tagline: string;
  description: string;
  image?: string;
}

export const HERO_ALLEY_IMAGE = '/src/assets/images/noir_hero_alley_1796598927877.jpg';

export const ROLES_META: Record<RoleId, RoleMeta> = {
  mafia_boss: {
    id: 'mafia_boss',
    name: 'شيخ المافيا',
    faction: 'mafia',
    factionLabel: 'فريق المافيا',
    tagline: 'العقل المدبر بالظلام',
    description:
      'يختار ضحية القتل كل ليلة، ويظهر للمحقق على إنه "مافيا". إذا بقى وحده من المافيا يكدر يقتل ويسكّت بنفس الليلة.',
    image: '/src/assets/images/role_mafia_boss_1796598927562.jpg',
  },
  mafia_normal: {
    id: 'mafia_normal',
    name: 'مافيا عادي',
    faction: 'mafia',
    factionLabel: 'فريق المافيا',
    tagline: 'منفذ أوامر العصابة',
    description:
      'يساند العصابة بالنهار، وإذا مات شيخ المافيا يصوّت ويا باقي المافيا العاديين على ضحية الليل. إذا بقى وحده ياخذ القتل والتسكيت.',
  },
  mafia_silencer: {
    id: 'mafia_silencer',
    name: 'مافيا التسكيت',
    faction: 'mafia',
    factionLabel: 'فريق المافيا',
    tagline: 'قاطع الألسن بالليل',
    description:
      'يسكّت لاعب واحد لجولة وحدة؛ اللاعب المسكّت ما يكدر يحچي بالنقاش بس يكدر يصوّت. إذا بقى وحده تصير عنده قدرتي القتل والتسكيت.',
  },
  doctor: {
    id: 'doctor',
    name: 'طبيب',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'حارس الأرواح بالليل',
    description:
      'ينقذ لاعب واحد كل ليلة من القتل. يكدر ينقذ نفسه مرة وحدة كل جولتين (جولة إي، الجولة اللي بعدها لا).',
    image: '/src/assets/images/role_doctor_1796598927331.jpg',
  },
  sniper: {
    id: 'sniper',
    name: 'قناص',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'طلقة وحدة تحسم المصير',
    description:
      'عنده رصاصة وحدة بس بكل اللعبة، يكدر يستعملها بأي ليلة يختارها أو يحتفظ بيها للوقت المناسب.',
    image: '/src/assets/images/role_sniper_1796598928083.jpg',
  },
  mayor: {
    id: 'mayor',
    name: 'عمدة',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'صوته يوزن ثلاثة',
    description:
      'يكدر يكشف عن نفسه مرة وحدة بالنهار، وبعد ما ينكشف ينحسب صوته بالتصويت بثلاث أصوات.',
    image: '/src/assets/images/role_mayor_1796598928561.jpg',
  },
  good_boy: {
    id: 'good_boy',
    name: 'ولد صالح',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'ما يروح لوحده أبداً',
    description:
      'إذا انقتل بالليل أو انصوت عليه وطلع من اللعبة، يسحب وياه لاعب حي عشوائي (سواء كان مافيا أو مواطن).',
  },
  detective: {
    id: 'detective',
    name: 'محقق',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'صائد الأسرار والملفات',
    description:
      'كل ليلة يفحص لاعب واحد: إذا طلع من المافيا تشعل شاشته خضراء "مافيا: نعم"، وإذا لا تشعل حمراء "لا".',
    image: '/src/assets/images/role_detective_1796598927753.jpg',
  },
  citizen: {
    id: 'citizen',
    name: 'مواطن',
    faction: 'town',
    factionLabel: 'فريق المواطنين',
    tagline: 'أهل الكراكشة الأصليين',
    description:
      'ما عنده قدرة بالليل، بس عقله وحضوره بالنقاش والتصويت هم السلاح الأساسي لكشف المافيا.',
  },
};

export const CONFIGURABLE_ROLE_ORDER: Array<Exclude<RoleId, 'citizen'>> = [
  'mafia_boss',
  'mafia_silencer',
  'mafia_normal',
  'doctor',
  'detective',
  'sniper',
  'mayor',
  'good_boy',
];

export function deathReasonLabel(reason: string | null | undefined): string {
  switch (reason) {
    case 'killed_night':
      return 'انقتل بليل الكراكشة';
    case 'sniper_shot':
      return 'انضرب برصاصة القناص';
    case 'voted_out':
      return 'انطرد بتصويت النهار';
    case 'good_boy_drag':
      return 'انسحب ويا الولد الصالح';
    case 'kicked':
      return 'انطرد من الغرفة';
    default:
      return 'طلع من اللعبة';
  }
}
