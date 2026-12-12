import {
  formatHourLabel,
  formatSlotId,
  getISTParts,
  getSlotPeriod,
  SLOT_HOURS,
  type Ground,
  type GroundSlot,
  type SlotPriority,
} from '../../shared/contracts';

export function buildSeedGrounds(): Ground[] {
  const now = getISTParts().timestampIST;
  return [
    {
      id: 'ground-koramangala',
      name: 'Koramangala Youth Community Ground',
      nameMap: {
        en: 'Koramangala Youth Community Ground',
        kn: 'ಕೋರಮಂಗಲ ಯುವ ಸಮುದಾಯ ಮೈದಾನ',
        hi: 'कोरमंगला युवा सामुदायिक मैदान',
      },
      city: 'Bengaluru',
      area: 'Koramangala 4th Block',
      address: '80 Feet Road, Near BDA Complex, Koramangala, Bengaluru 560034',
      distanceKm: 1.4,
      coordinates: { lat: 12.9352, lng: 77.6245 },
      sportTypes: ['Cricket', 'Football'],
      pricePerHour: 0,
      isFreeCommunity: true,
      amenities: ['Drinking Water', 'First Aid Kit', 'Practice Nets', 'Shaded Dugout', 'Free Parking'],
      imageUrl: '/src/assets/images/ground_koramangala_cricket_1796404664825.jpg',
      rating: 4.8,
      isActive: true,
      latestConditionPulse: {
        status: 'playable',
        updatedByUid: 'seed-caretaker',
        updatedByName: 'Ramesh (Caretaker)',
        updatedAt: now,
      },
      createdAt: now,
    },
    {
      id: 'ground-jayanagar',
      name: 'Jayanagar Civic Courts',
      nameMap: {
        en: 'Jayanagar Civic Courts',
        kn: 'ಜಯನಗರ ನಾಗರಿಕ ಕ್ರೀಡಾಂಗಣ',
        hi: 'जयनगर सिविक स्पोर्ट्स कोर्ट',
      },
      city: 'Bengaluru',
      area: 'Jayanagar 4th Block',
      address: '11th Main Road, Madhavan Park, Jayanagar, Bengaluru 560011',
      distanceKm: 2.8,
      coordinates: { lat: 12.925, lng: 77.5938 },
      sportTypes: ['Badminton', 'Basketball', 'Volleyball'],
      pricePerHour: 0,
      isFreeCommunity: true,
      amenities: ['Acrylic Courts', 'LED Floodlights', 'Drinking Water', 'Washrooms', 'Wheelchair Access'],
      imageUrl: '/src/assets/images/ground_jayanagar_courts_1796404663514.jpg',
      rating: 4.7,
      isActive: true,
      latestConditionPulse: {
        status: 'playable',
        updatedByUid: 'seed-caretaker',
        updatedByName: 'Kavitha (Coach)',
        updatedAt: now,
      },
      createdAt: now,
    },
    {
      id: 'ground-indiranagar',
      name: 'Indiranagar Pro 7s Turf',
      nameMap: {
        en: 'Indiranagar Pro 7s Turf',
        kn: 'ಇಂದಿರಾನಗರ ಪ್ರೊ 7s ಟರ್ಫ್',
        hi: 'इंदिरानगर प्रो 7s टर्फ़',
      },
      city: 'Bengaluru',
      area: 'Indiranagar 100ft Rd',
      address: '12th Main, HAL 2nd Stage, Indiranagar, Bengaluru 560038',
      distanceKm: 3.6,
      coordinates: { lat: 12.9784, lng: 77.6408 },
      sportTypes: ['Football', 'Cricket'],
      pricePerHour: 800,
      isFreeCommunity: false,
      amenities: ['FIFA Turf', 'Stadium LED Lights', 'Bibs & Cones', 'Changing Rooms', 'Filtered Water'],
      imageUrl: '/src/assets/images/ground_indiranagar_turf_1796404666464.jpg',
      rating: 4.9,
      isActive: true,
      latestConditionPulse: {
        status: 'playable',
        updatedByUid: 'seed-caretaker',
        updatedByName: 'Suresh (Manager)',
        updatedAt: now,
      },
      createdAt: now,
    },
    {
      id: 'ground-hsr',
      name: 'HSR Smash Indoor Arena',
      nameMap: {
        en: 'HSR Smash Indoor Arena',
        kn: 'ಎಚ್‌ಎಸ್‌ಆರ್ ಸ್ಮ್ಯಾಶ್ ಒಳಾಂಗಣ ಅರೀನಾ',
        hi: 'एचएसआर स्मैश इंडोर एरीना',
      },
      city: 'Bengaluru',
      area: 'HSR Layout Sector 2',
      address: '27th Main Road, Sector 2, HSR Layout, Bengaluru 560102',
      distanceKm: 4.1,
      coordinates: { lat: 12.9116, lng: 77.6389 },
      sportTypes: ['Badminton', 'Volleyball'],
      pricePerHour: 450,
      isFreeCommunity: false,
      amenities: ['BWF Cushioned Mats', 'All-Weather Indoor', 'Anti-Glare Lighting', 'Shoe Rental', 'Locker Room'],
      imageUrl: '/src/assets/images/ground_hsr_badminton_1796404664661.jpg',
      rating: 4.8,
      isActive: true,
      latestConditionPulse: {
        status: 'playable',
        updatedByUid: 'seed-caretaker',
        updatedByName: 'Ananya (Host)',
        updatedAt: now,
      },
      createdAt: now,
    },
  ];
}

export function getDefaultSlotPriority(hour: number, isFreeCommunity: boolean): SlotPriority {
  if (isFreeCommunity && (hour === 6 || hour === 16)) {
    return 'under18_free';
  }
  if (hour === 7 || hour === 17) {
    return 'women_priority';
  }
  return 'standard';
}

export function buildDaySlots(
  groundId: string,
  dateIST: string,
  isFreeCommunity: boolean
): GroundSlot[] {
  return SLOT_HOURS.map((hour) => ({
    id: formatSlotId(dateIST, hour),
    groundId,
    dateIST,
    startTime: formatHourLabel(hour),
    endTime: formatHourLabel(hour + 1),
    hour,
    period: getSlotPeriod(hour),
    status: 'available',
    priority: getDefaultSlotPriority(hour, isFreeCommunity),
    heldByUid: null,
    heldUntil: null,
    bookingId: null,
    waitlistCount: 0,
  }));
}
