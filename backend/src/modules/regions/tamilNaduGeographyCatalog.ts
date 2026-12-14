export interface TamilNaduLocalitySeed {
  id: string;
  code: string;
  nameEn: string;
  nameTa?: string;
}

export interface TamilNaduDistrictSeed {
  id: string;
  code: string;
  nameEn: string;
  nameTa: string;
  localities: TamilNaduLocalitySeed[];
}

interface RawDistrictEntry {
  index: number;
  id?: string;
  code: string;
  nameEn: string;
  nameTa: string;
  places: Array<{ codeSuffix: string; nameEn: string; id?: string; codeOverride?: string }>;
}

const RAW_TAMIL_NADU_DISTRICTS: RawDistrictEntry[] = [
  {
    index: 1,
    id: '22222222-2222-4222-8222-222222222101',
    code: 'TN-CHN-DEMO',
    nameEn: 'Chennai',
    nameTa: 'சென்னை',
    places: [
      { id: '33333333-3333-4333-8333-333333333101', codeOverride: 'TN-CHN-ADYAR', codeSuffix: '01', nameEn: 'Adyar' },
      { id: '33333333-3333-4333-8333-333333333102', codeOverride: 'TN-CHN-MYL', codeSuffix: '02', nameEn: 'Mylapore' },
      { id: '33333333-3333-4333-8333-333333333103', codeOverride: 'TN-CHN-TND', codeSuffix: '03', nameEn: 'Tondiarpet' },
      { codeSuffix: '04', nameEn: 'Ambattur' },
      { codeSuffix: '05', nameEn: 'Anna Nagar' },
      { codeSuffix: '06', nameEn: 'Guindy' },
      { codeSuffix: '07', nameEn: 'Madhavaram' },
      { codeSuffix: '08', nameEn: 'Perambur' },
      { codeSuffix: '09', nameEn: 'Royapuram' },
      { codeSuffix: '10', nameEn: 'Sholinganallur' },
      { codeSuffix: '11', nameEn: 'Tambaram Border / Pallikaranai' },
      { codeSuffix: '12', nameEn: 'Velachery' }
    ]
  },
  {
    index: 2,
    code: 'TN-ARY',
    nameEn: 'Ariyalur',
    nameTa: 'அரியலூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Ariyalur' },
      { codeSuffix: '02', nameEn: 'Andimadam' },
      { codeSuffix: '03', nameEn: 'Gangaikondacholapuram' },
      { codeSuffix: '04', nameEn: 'Jayankondam' },
      { codeSuffix: '05', nameEn: 'Kallankurichi' },
      { codeSuffix: '06', nameEn: 'Keezhapalur' },
      { codeSuffix: '07', nameEn: 'Sendurai' },
      { codeSuffix: '08', nameEn: 'T. Palur' },
      { codeSuffix: '09', nameEn: 'Thirumanur' },
      { codeSuffix: '10', nameEn: 'Udayarpalayam' },
      { codeSuffix: '11', nameEn: 'Varadarajanpettai' },
      { codeSuffix: '12', nameEn: 'Vikramangalam' }
    ]
  },
  {
    index: 3,
    code: 'TN-CGL',
    nameEn: 'Chengalpattu',
    nameTa: 'செங்கல்பட்டு',
    places: [
      { codeSuffix: '01', nameEn: 'Chengalpattu' },
      { codeSuffix: '02', nameEn: 'Cheyyur' },
      { codeSuffix: '03', nameEn: 'Guduvancheri' },
      { codeSuffix: '04', nameEn: 'Kalpakkam' },
      { codeSuffix: '05', nameEn: 'Kelambakkam' },
      { codeSuffix: '06', nameEn: 'Madurantakam' },
      { codeSuffix: '07', nameEn: 'Mahabalipuram (Mamallapuram)' },
      { codeSuffix: '08', nameEn: 'Maraimalai Nagar' },
      { codeSuffix: '09', nameEn: 'Pallavaram' },
      { codeSuffix: '10', nameEn: 'Tambaram' },
      { codeSuffix: '11', nameEn: 'Thirukazhukundram' },
      { codeSuffix: '12', nameEn: 'Thiruporur' }
    ]
  },
  {
    index: 4,
    code: 'TN-CBE',
    nameEn: 'Coimbatore',
    nameTa: 'கோயம்புத்தூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Coimbatore North' },
      { codeSuffix: '02', nameEn: 'Coimbatore South' },
      { codeSuffix: '03', nameEn: 'Anaimalai' },
      { codeSuffix: '04', nameEn: 'Annur' },
      { codeSuffix: '05', nameEn: 'Kinathukadavu' },
      { codeSuffix: '06', nameEn: 'Madukkarai' },
      { codeSuffix: '07', nameEn: 'Mettupalayam' },
      { codeSuffix: '08', nameEn: 'Perur' },
      { codeSuffix: '09', nameEn: 'Pollachi' },
      { codeSuffix: '10', nameEn: 'Sulur' },
      { codeSuffix: '11', nameEn: 'Thondamuthur' },
      { codeSuffix: '12', nameEn: 'Valparai' }
    ]
  },
  {
    index: 5,
    code: 'TN-CUD',
    nameEn: 'Cuddalore',
    nameTa: 'கடலூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Cuddalore' },
      { codeSuffix: '02', nameEn: 'Bhuvanagiri' },
      { codeSuffix: '03', nameEn: 'Chidambaram' },
      { codeSuffix: '04', nameEn: 'Kattumannarkoil' },
      { codeSuffix: '05', nameEn: 'Kurinjipadi' },
      { codeSuffix: '06', nameEn: 'Neyveli' },
      { codeSuffix: '07', nameEn: 'Panruti' },
      { codeSuffix: '08', nameEn: 'Parangipettai' },
      { codeSuffix: '09', nameEn: 'Srimushnam' },
      { codeSuffix: '10', nameEn: 'Tittakudi' },
      { codeSuffix: '11', nameEn: 'Veppur' },
      { codeSuffix: '12', nameEn: 'Vriddhachalam' }
    ]
  },
  {
    index: 6,
    code: 'TN-DPI',
    nameEn: 'Dharmapuri',
    nameTa: 'தர்மபுரி',
    places: [
      { codeSuffix: '01', nameEn: 'Dharmapuri' },
      { codeSuffix: '02', nameEn: 'Harur' },
      { codeSuffix: '03', nameEn: 'Hogenakkal' },
      { codeSuffix: '04', nameEn: 'Karimangalam' },
      { codeSuffix: '05', nameEn: 'Marandahalli' },
      { codeSuffix: '06', nameEn: 'Morappur' },
      { codeSuffix: '07', nameEn: 'Nallampalli' },
      { codeSuffix: '08', nameEn: 'Palacode' },
      { codeSuffix: '09', nameEn: 'Pappireddipatti' },
      { codeSuffix: '10', nameEn: 'Pennagaram' },
      { codeSuffix: '11', nameEn: 'Kadathur' },
      { codeSuffix: '12', nameEn: 'Kambainallur' }
    ]
  },
  {
    index: 7,
    code: 'TN-DGL',
    nameEn: 'Dindigul',
    nameTa: 'திண்டுக்கல்',
    places: [
      { codeSuffix: '01', nameEn: 'Dindigul' },
      { codeSuffix: '02', nameEn: 'Athoor' },
      { codeSuffix: '03', nameEn: 'Batlagundu' },
      { codeSuffix: '04', nameEn: 'Gujiliamparai' },
      { codeSuffix: '05', nameEn: 'Kodaikanal' },
      { codeSuffix: '06', nameEn: 'Natham' },
      { codeSuffix: '07', nameEn: 'Nilakottai' },
      { codeSuffix: '08', nameEn: 'Oddanchatram' },
      { codeSuffix: '09', nameEn: 'Palani' },
      { codeSuffix: '10', nameEn: 'Reddiarchatram' },
      { codeSuffix: '11', nameEn: 'Vedasandur' },
      { codeSuffix: '12', nameEn: 'Vellodu' }
    ]
  },
  {
    index: 8,
    code: 'TN-ERD',
    nameEn: 'Erode',
    nameTa: 'ஈரோடு',
    places: [
      { codeSuffix: '01', nameEn: 'Erode' },
      { codeSuffix: '02', nameEn: 'Anthiyur' },
      { codeSuffix: '03', nameEn: 'Bhavani' },
      { codeSuffix: '04', nameEn: 'Chennimalai' },
      { codeSuffix: '05', nameEn: 'Gobichettipalayam' },
      { codeSuffix: '06', nameEn: 'Kodumudi' },
      { codeSuffix: '07', nameEn: 'Modakkurichi' },
      { codeSuffix: '08', nameEn: 'Nambiyur' },
      { codeSuffix: '09', nameEn: 'Perundurai' },
      { codeSuffix: '10', nameEn: 'Sathyamangalam' },
      { codeSuffix: '11', nameEn: 'Thalavadi' },
      { codeSuffix: '12', nameEn: 'Vellakoil Border / Sivagiri' }
    ]
  },
  {
    index: 9,
    code: 'TN-KLK',
    nameEn: 'Kallakurichi',
    nameTa: 'கள்ளக்குறிச்சி',
    places: [
      { codeSuffix: '01', nameEn: 'Kallakurichi' },
      { codeSuffix: '02', nameEn: 'Chinnasalem' },
      { codeSuffix: '03', nameEn: 'Kalvarayan Hills' },
      { codeSuffix: '04', nameEn: 'Kachirapalayam' },
      { codeSuffix: '05', nameEn: 'Manalurpet' },
      { codeSuffix: '06', nameEn: 'Rishivandiyam' },
      { codeSuffix: '07', nameEn: 'Sankarapuram' },
      { codeSuffix: '08', nameEn: 'Thiagadurgam' },
      { codeSuffix: '09', nameEn: 'Tirukoilur' },
      { codeSuffix: '10', nameEn: 'Ulundurpet' },
      { codeSuffix: '11', nameEn: 'Vadakkanandal' },
      { codeSuffix: '12', nameEn: 'Varanjaram' }
    ]
  },
  {
    index: 10,
    code: 'TN-KPM',
    nameEn: 'Kancheepuram',
    nameTa: 'காஞ்சிபுரம்',
    places: [
      { codeSuffix: '01', nameEn: 'Kancheepuram' },
      { codeSuffix: '02', nameEn: 'Ayyampettai' },
      { codeSuffix: '03', nameEn: 'Kundrathur' },
      { codeSuffix: '04', nameEn: 'Mangadu' },
      { codeSuffix: '05', nameEn: 'Orikkai' },
      { codeSuffix: '06', nameEn: 'Padappai' },
      { codeSuffix: '07', nameEn: 'Salavakkam' },
      { codeSuffix: '08', nameEn: 'Sriperumbudur' },
      { codeSuffix: '09', nameEn: 'Sunguvarchatram' },
      { codeSuffix: '10', nameEn: 'Uthiramerur' },
      { codeSuffix: '11', nameEn: 'Walajabad' },
      { codeSuffix: '12', nameEn: 'Thenneri' }
    ]
  },
  {
    index: 11,
    code: 'TN-KKM',
    nameEn: 'Kanniyakumari',
    nameTa: 'கன்னியாகுமரி',
    places: [
      { codeSuffix: '01', nameEn: 'Nagercoil' },
      { codeSuffix: '02', nameEn: 'Agastheeswaram' },
      { codeSuffix: '03', nameEn: 'Colachel' },
      { codeSuffix: '04', nameEn: 'Eraniel' },
      { codeSuffix: '05', nameEn: 'Kalkulam' },
      { codeSuffix: '06', nameEn: 'Kanniyakumari' },
      { codeSuffix: '07', nameEn: 'Killiyoor' },
      { codeSuffix: '08', nameEn: 'Kuzhithurai' },
      { codeSuffix: '09', nameEn: 'Marthandam' },
      { codeSuffix: '10', nameEn: 'Padmanabhapuram' },
      { codeSuffix: '11', nameEn: 'Thiruvattar' },
      { codeSuffix: '12', nameEn: 'Vilavancode' }
    ]
  },
  {
    index: 12,
    code: 'TN-KRR',
    nameEn: 'Karur',
    nameTa: 'கரூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Karur' },
      { codeSuffix: '02', nameEn: 'Aravakurichi' },
      { codeSuffix: '03', nameEn: 'Chinnadharapuram' },
      { codeSuffix: '04', nameEn: 'Kadavur' },
      { codeSuffix: '05', nameEn: 'Krishnarayapuram' },
      { codeSuffix: '06', nameEn: 'Kulithalai' },
      { codeSuffix: '07', nameEn: 'Manmangalam' },
      { codeSuffix: '08', nameEn: 'Mayanur' },
      { codeSuffix: '09', nameEn: 'Nangavaram' },
      { codeSuffix: '10', nameEn: 'Pallapatti' },
      { codeSuffix: '11', nameEn: 'Pugalur' },
      { codeSuffix: '12', nameEn: 'Tharagampatti' }
    ]
  },
  {
    index: 13,
    code: 'TN-KRI',
    nameEn: 'Krishnagiri',
    nameTa: 'கிருஷ்ணகிரி',
    places: [
      { codeSuffix: '01', nameEn: 'Krishnagiri' },
      { codeSuffix: '02', nameEn: 'Anchetty' },
      { codeSuffix: '03', nameEn: 'Bargur' },
      { codeSuffix: '04', nameEn: 'Denkanikottai' },
      { codeSuffix: '05', nameEn: 'Hosur' },
      { codeSuffix: '06', nameEn: 'Kaveripattinam' },
      { codeSuffix: '07', nameEn: 'Kelamangalam' },
      { codeSuffix: '08', nameEn: 'Mathur' },
      { codeSuffix: '09', nameEn: 'Pochampalli' },
      { codeSuffix: '10', nameEn: 'Shoolagiri' },
      { codeSuffix: '11', nameEn: 'Thally' },
      { codeSuffix: '12', nameEn: 'Uthangarai' }
    ]
  },
  {
    index: 14,
    code: 'TN-MDU',
    nameEn: 'Madurai',
    nameTa: 'மதுரை',
    places: [
      { codeSuffix: '01', nameEn: 'Madurai City' },
      { codeSuffix: '02', nameEn: 'Alanganallur' },
      { codeSuffix: '03', nameEn: 'Chekkanurani' },
      { codeSuffix: '04', nameEn: 'Elumalai' },
      { codeSuffix: '05', nameEn: 'Kalligudi' },
      { codeSuffix: '06', nameEn: 'Melur' },
      { codeSuffix: '07', nameEn: 'Peraiyur' },
      { codeSuffix: '08', nameEn: 'Sholavandan' },
      { codeSuffix: '09', nameEn: 'Thirumangalam' },
      { codeSuffix: '10', nameEn: 'Thiruparankundram' },
      { codeSuffix: '11', nameEn: 'Usilampatti' },
      { codeSuffix: '12', nameEn: 'Vadipatti' }
    ]
  },
  {
    index: 15,
    code: 'TN-MYD',
    nameEn: 'Mayiladuthurai',
    nameTa: 'மயிலாடுதுறை',
    places: [
      { codeSuffix: '01', nameEn: 'Mayiladuthurai' },
      { codeSuffix: '02', nameEn: 'Kuthalam' },
      { codeSuffix: '03', nameEn: 'Manalmedu' },
      { codeSuffix: '04', nameEn: 'Poompuhar' },
      { codeSuffix: '05', nameEn: 'Sembanarkoil' },
      { codeSuffix: '06', nameEn: 'Sirkazhi' },
      { codeSuffix: '07', nameEn: 'Tharangambadi (Tranquebar)' },
      { codeSuffix: '08', nameEn: 'Thirukadaiyur' },
      { codeSuffix: '09', nameEn: 'Vaitheeswarankoil' },
      { codeSuffix: '10', nameEn: 'Kollidam' },
      { codeSuffix: '11', nameEn: 'Komal' },
      { codeSuffix: '12', nameEn: 'Pazhayar' }
    ]
  },
  {
    index: 16,
    code: 'TN-NGP',
    nameEn: 'Nagapattinam',
    nameTa: 'நாகப்பட்டினம்',
    places: [
      { codeSuffix: '01', nameEn: 'Nagapattinam' },
      { codeSuffix: '02', nameEn: 'Keezhvelur' },
      { codeSuffix: '03', nameEn: 'Kilvelur' },
      { codeSuffix: '04', nameEn: 'Kodiakkarai (Point Calimere)' },
      { codeSuffix: '05', nameEn: 'Nagore' },
      { codeSuffix: '06', nameEn: 'Sikkal' },
      { codeSuffix: '07', nameEn: 'Thalanayar' },
      { codeSuffix: '08', nameEn: 'Thirukkuvalai' },
      { codeSuffix: '09', nameEn: 'Thirumarugal' },
      { codeSuffix: '10', nameEn: 'Vedaranyam' },
      { codeSuffix: '11', nameEn: 'Velankanni' },
      { codeSuffix: '12', nameEn: 'Voimedu' }
    ]
  },
  {
    index: 17,
    code: 'TN-NMK',
    nameEn: 'Namakkal',
    nameTa: 'நாமக்கல்',
    places: [
      { codeSuffix: '01', nameEn: 'Namakkal' },
      { codeSuffix: '02', nameEn: 'Erumapatti' },
      { codeSuffix: '03', nameEn: 'Kolli Hills (Semmedu)' },
      { codeSuffix: '04', nameEn: 'Komarapalayam' },
      { codeSuffix: '05', nameEn: 'Mohanur' },
      { codeSuffix: '06', nameEn: 'Pallipalayam' },
      { codeSuffix: '07', nameEn: 'Paramathi Velur' },
      { codeSuffix: '08', nameEn: 'Puduchatram' },
      { codeSuffix: '09', nameEn: 'Rasipuram' },
      { codeSuffix: '10', nameEn: 'Sendamangalam' },
      { codeSuffix: '11', nameEn: 'Tiruchengode' },
      { codeSuffix: '12', nameEn: 'Vennandur' }
    ]
  },
  {
    index: 18,
    code: 'TN-NLG',
    nameEn: 'Nilgiris',
    nameTa: 'நீலகிரி',
    places: [
      { codeSuffix: '01', nameEn: 'Udhagamandalam (Ooty)' },
      { codeSuffix: '02', nameEn: 'Coonoor' },
      { codeSuffix: '03', nameEn: 'Devala' },
      { codeSuffix: '04', nameEn: 'Gudalur' },
      { codeSuffix: '05', nameEn: 'Ketti' },
      { codeSuffix: '06', nameEn: 'Kotagiri' },
      { codeSuffix: '07', nameEn: 'Kundah' },
      { codeSuffix: '08', nameEn: 'Manjoor' },
      { codeSuffix: '09', nameEn: 'Masinagudi' },
      { codeSuffix: '10', nameEn: 'Naduvattam' },
      { codeSuffix: '11', nameEn: 'Pandalur' },
      { codeSuffix: '12', nameEn: 'Wellington' }
    ]
  },
  {
    index: 19,
    code: 'TN-PBL',
    nameEn: 'Perambalur',
    nameTa: 'பெரம்பலூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Perambalur' },
      { codeSuffix: '02', nameEn: 'Alathur' },
      { codeSuffix: '03', nameEn: 'Arumbavur' },
      { codeSuffix: '04', nameEn: 'Chettikulam' },
      { codeSuffix: '05', nameEn: 'Esanai' },
      { codeSuffix: '06', nameEn: 'Kunnam' },
      { codeSuffix: '07', nameEn: 'Labbaikudikadu' },
      { codeSuffix: '08', nameEn: 'Padalur' },
      { codeSuffix: '09', nameEn: 'Poolambadi' },
      { codeSuffix: '10', nameEn: 'Siruvachur' },
      { codeSuffix: '11', nameEn: 'Valikandapuram' },
      { codeSuffix: '12', nameEn: 'Veppanthattai' }
    ]
  },
  {
    index: 20,
    code: 'TN-PDK',
    nameEn: 'Pudukkottai',
    nameTa: 'புதுக்கோட்டை',
    places: [
      { codeSuffix: '01', nameEn: 'Pudukkottai' },
      { codeSuffix: '02', nameEn: 'Alangudi' },
      { codeSuffix: '03', nameEn: 'Aranthangi' },
      { codeSuffix: '04', nameEn: 'Avudaiyarkoil' },
      { codeSuffix: '05', nameEn: 'Gandarvakottai' },
      { codeSuffix: '06', nameEn: 'Illuppur' },
      { codeSuffix: '07', nameEn: 'Karambakudi' },
      { codeSuffix: '08', nameEn: 'Keeranur' },
      { codeSuffix: '09', nameEn: 'Kulathur' },
      { codeSuffix: '10', nameEn: 'Manamelkudi' },
      { codeSuffix: '11', nameEn: 'Ponnamaravathi' },
      { codeSuffix: '12', nameEn: 'Thirumayam' }
    ]
  },
  {
    index: 21,
    code: 'TN-RMD',
    nameEn: 'Ramanathapuram',
    nameTa: 'ராமநாதபுரம்',
    places: [
      { codeSuffix: '01', nameEn: 'Ramanathapuram' },
      { codeSuffix: '02', nameEn: 'Abiramam' },
      { codeSuffix: '03', nameEn: 'Kadaladi' },
      { codeSuffix: '04', nameEn: 'Kamuthi' },
      { codeSuffix: '05', nameEn: 'Keelakarai' },
      { codeSuffix: '06', nameEn: 'Mandapam' },
      { codeSuffix: '07', nameEn: 'Mudukulathur' },
      { codeSuffix: '08', nameEn: 'Pamban' },
      { codeSuffix: '09', nameEn: 'Paramakudi' },
      { codeSuffix: '10', nameEn: 'Rameswaram' },
      { codeSuffix: '11', nameEn: 'Sayalgudi' },
      { codeSuffix: '12', nameEn: 'Thiruvadanai' }
    ]
  },
  {
    index: 22,
    code: 'TN-RPT',
    nameEn: 'Ranipet',
    nameTa: 'ராணிப்பேட்டை',
    places: [
      { codeSuffix: '01', nameEn: 'Ranipet' },
      { codeSuffix: '02', nameEn: 'Arakkonam' },
      { codeSuffix: '03', nameEn: 'Arcot' },
      { codeSuffix: '04', nameEn: 'Kalavai' },
      { codeSuffix: '05', nameEn: 'Kaveripakkam' },
      { codeSuffix: '06', nameEn: 'Melvisharam' },
      { codeSuffix: '07', nameEn: 'Nemili' },
      { codeSuffix: '08', nameEn: 'Panapakkam' },
      { codeSuffix: '09', nameEn: 'Sholinghur' },
      { codeSuffix: '10', nameEn: 'Thimiri' },
      { codeSuffix: '11', nameEn: 'Walajah' },
      { codeSuffix: '12', nameEn: 'Sipcot / Mukundarayapuram' }
    ]
  },
  {
    index: 23,
    code: 'TN-SLM',
    nameEn: 'Salem',
    nameTa: 'சேலம்',
    places: [
      { codeSuffix: '01', nameEn: 'Salem' },
      { codeSuffix: '02', nameEn: 'Attur' },
      { codeSuffix: '03', nameEn: 'Edappadi' },
      { codeSuffix: '04', nameEn: 'Gangavalli' },
      { codeSuffix: '05', nameEn: 'Kadayampatti' },
      { codeSuffix: '06', nameEn: 'Mettur' },
      { codeSuffix: '07', nameEn: 'Omalur' },
      { codeSuffix: '08', nameEn: 'Pethanaickenpalayam' },
      { codeSuffix: '09', nameEn: 'Sankari' },
      { codeSuffix: '10', nameEn: 'Thammampatti' },
      { codeSuffix: '11', nameEn: 'Vazhapadi' },
      { codeSuffix: '12', nameEn: 'Yercaud' }
    ]
  },
  {
    index: 24,
    code: 'TN-SVG',
    nameEn: 'Sivaganga',
    nameTa: 'சிவகங்கை',
    places: [
      { codeSuffix: '01', nameEn: 'Sivaganga' },
      { codeSuffix: '02', nameEn: 'Devakottai' },
      { codeSuffix: '03', nameEn: 'Ilayangudi' },
      { codeSuffix: '04', nameEn: 'Kalayarkoil' },
      { codeSuffix: '05', nameEn: 'Karaikudi' },
      { codeSuffix: '06', nameEn: 'Manamadurai' },
      { codeSuffix: '07', nameEn: 'Nattarasankottai' },
      { codeSuffix: '08', nameEn: 'Pallathur' },
      { codeSuffix: '09', nameEn: 'Singampunari' },
      { codeSuffix: '10', nameEn: 'Thiruppuvanam' },
      { codeSuffix: '11', nameEn: 'Tirupathur (Sivaganga)' },
      { codeSuffix: '12', nameEn: 'Keeladi' }
    ]
  },
  {
    index: 25,
    code: 'TN-TKS',
    nameEn: 'Tenkasi',
    nameTa: 'தென்காசி',
    places: [
      { codeSuffix: '01', nameEn: 'Tenkasi' },
      { codeSuffix: '02', nameEn: 'Alangulam' },
      { codeSuffix: '03', nameEn: 'Courtallam' },
      { codeSuffix: '04', nameEn: 'Kadayanallur' },
      { codeSuffix: '05', nameEn: 'Pavoorchatram' },
      { codeSuffix: '06', nameEn: 'Puliyangudi' },
      { codeSuffix: '07', nameEn: 'Sankarankovil' },
      { codeSuffix: '08', nameEn: 'Shenkottai' },
      { codeSuffix: '09', nameEn: 'Sivagiri' },
      { codeSuffix: '10', nameEn: 'Thiruvengadam' },
      { codeSuffix: '11', nameEn: 'Vasudevanallur' },
      { codeSuffix: '12', nameEn: 'Veerakeralampudur' }
    ]
  },
  {
    index: 26,
    code: 'TN-TNJ',
    nameEn: 'Thanjavur',
    nameTa: 'தஞ்சாவூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Thanjavur' },
      { codeSuffix: '02', nameEn: 'Adirampattinam' },
      { codeSuffix: '03', nameEn: 'Ammapettai' },
      { codeSuffix: '04', nameEn: 'Budalur' },
      { codeSuffix: '05', nameEn: 'Kumbakonam' },
      { codeSuffix: '06', nameEn: 'Orathanadu' },
      { codeSuffix: '07', nameEn: 'Papanasam' },
      { codeSuffix: '08', nameEn: 'Pattukkottai' },
      { codeSuffix: '09', nameEn: 'Peravurani' },
      { codeSuffix: '10', nameEn: 'Swamimalai' },
      { codeSuffix: '11', nameEn: 'Thiruvaiyaru' },
      { codeSuffix: '12', nameEn: 'Thiruvidaimarudur' }
    ]
  },
  {
    index: 27,
    code: 'TN-THN',
    nameEn: 'Theni',
    nameTa: 'தேனி',
    places: [
      { codeSuffix: '01', nameEn: 'Theni' },
      { codeSuffix: '02', nameEn: 'Andipatti' },
      { codeSuffix: '03', nameEn: 'Bodinayakanur' },
      { codeSuffix: '04', nameEn: 'Chinnamanur' },
      { codeSuffix: '05', nameEn: 'Cumbum' },
      { codeSuffix: '06', nameEn: 'Gudalur (Theni)' },
      { codeSuffix: '07', nameEn: 'Kadamalaikundu' },
      { codeSuffix: '08', nameEn: 'Periyakulam' },
      { codeSuffix: '09', nameEn: 'Thevaram' },
      { codeSuffix: '10', nameEn: 'Uthamapalayam' },
      { codeSuffix: '11', nameEn: 'Vaigai Dam' },
      { codeSuffix: '12', nameEn: 'Varusanadu' }
    ]
  },
  {
    index: 28,
    code: 'TN-THO',
    nameEn: 'Thoothukudi',
    nameTa: 'தூத்துக்குடி',
    places: [
      { codeSuffix: '01', nameEn: 'Thoothukudi' },
      { codeSuffix: '02', nameEn: 'Alwarthirunagari' },
      { codeSuffix: '03', nameEn: 'Eral' },
      { codeSuffix: '04', nameEn: 'Ettayapuram' },
      { codeSuffix: '05', nameEn: 'Kayalpattinam' },
      { codeSuffix: '06', nameEn: 'Kayathar' },
      { codeSuffix: '07', nameEn: 'Kovilpatti' },
      { codeSuffix: '08', nameEn: 'Ottapidaram' },
      { codeSuffix: '09', nameEn: 'Sathankulam' },
      { codeSuffix: '10', nameEn: 'Srivaikuntam' },
      { codeSuffix: '11', nameEn: 'Tiruchendur' },
      { codeSuffix: '12', nameEn: 'Vilathikulam' }
    ]
  },
  {
    index: 29,
    code: 'TN-TRY',
    nameEn: 'Tiruchirappalli',
    nameTa: 'திருச்சிராப்பள்ளி',
    places: [
      { codeSuffix: '01', nameEn: 'Tiruchirappalli' },
      { codeSuffix: '02', nameEn: 'Lalgudi' },
      { codeSuffix: '03', nameEn: 'Manachanallur' },
      { codeSuffix: '04', nameEn: 'Manapparai' },
      { codeSuffix: '05', nameEn: 'Marungapuri' },
      { codeSuffix: '06', nameEn: 'Musiri' },
      { codeSuffix: '07', nameEn: 'Samayapuram' },
      { codeSuffix: '08', nameEn: 'Srirangam' },
      { codeSuffix: '09', nameEn: 'Thiruverumbur' },
      { codeSuffix: '10', nameEn: 'Thottiyam' },
      { codeSuffix: '11', nameEn: 'Thuraiyur' },
      { codeSuffix: '12', nameEn: 'Uppiliyapuram' }
    ]
  },
  {
    index: 30,
    code: 'TN-TVL',
    nameEn: 'Tirunelveli',
    nameTa: 'திருநெல்வேலி',
    places: [
      { codeSuffix: '01', nameEn: 'Tirunelveli' },
      { codeSuffix: '02', nameEn: 'Ambasamudram' },
      { codeSuffix: '03', nameEn: 'Cheranmahadevi' },
      { codeSuffix: '04', nameEn: 'Kalakad' },
      { codeSuffix: '05', nameEn: 'Kallidaikurichi' },
      { codeSuffix: '06', nameEn: 'Manimuthar' },
      { codeSuffix: '07', nameEn: 'Manur' },
      { codeSuffix: '08', nameEn: 'Nanguneri' },
      { codeSuffix: '09', nameEn: 'Palayamkottai' },
      { codeSuffix: '10', nameEn: 'Papanasam (Tirunelveli)' },
      { codeSuffix: '11', nameEn: 'Radhapuram' },
      { codeSuffix: '12', nameEn: 'Valliyoor' }
    ]
  },
  {
    index: 31,
    code: 'TN-TPT',
    nameEn: 'Tirupathur',
    nameTa: 'திருப்பத்தூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Tirupathur' },
      { codeSuffix: '02', nameEn: 'Alangayam' },
      { codeSuffix: '03', nameEn: 'Ambur' },
      { codeSuffix: '04', nameEn: 'Jolarpettai' },
      { codeSuffix: '05', nameEn: 'Kandili' },
      { codeSuffix: '06', nameEn: 'Madhanur' },
      { codeSuffix: '07', nameEn: 'Natrampalli' },
      { codeSuffix: '08', nameEn: 'Pudupettai' },
      { codeSuffix: '09', nameEn: 'Udayendiram' },
      { codeSuffix: '10', nameEn: 'Vaniyambadi' },
      { codeSuffix: '11', nameEn: 'Yelagiri Hills' },
      { codeSuffix: '12', nameEn: 'Koratti' }
    ]
  },
  {
    index: 32,
    code: 'TN-TPR',
    nameEn: 'Tiruppur',
    nameTa: 'திருப்பூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Tiruppur' },
      { codeSuffix: '02', nameEn: 'Avinashi' },
      { codeSuffix: '03', nameEn: 'Dharapuram' },
      { codeSuffix: '04', nameEn: 'Kangeyam' },
      { codeSuffix: '05', nameEn: 'Kundadam' },
      { codeSuffix: '06', nameEn: 'Madathukulam' },
      { codeSuffix: '07', nameEn: 'Mulanur' },
      { codeSuffix: '08', nameEn: 'Palladam' },
      { codeSuffix: '09', nameEn: 'Pongalur' },
      { codeSuffix: '10', nameEn: 'Udumalaipettai' },
      { codeSuffix: '11', nameEn: 'Uthukuli' },
      { codeSuffix: '12', nameEn: 'Vellakoil' }
    ]
  },
  {
    index: 33,
    code: 'TN-TLR',
    nameEn: 'Tiruvallur',
    nameTa: 'திருவள்ளூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Tiruvallur' },
      { codeSuffix: '02', nameEn: 'Avadi' },
      { codeSuffix: '03', nameEn: 'Gummidipoondi' },
      { codeSuffix: '04', nameEn: 'Minjur' },
      { codeSuffix: '05', nameEn: 'Pallipattu' },
      { codeSuffix: '06', nameEn: 'Ponneri' },
      { codeSuffix: '07', nameEn: 'Poonamallee' },
      { codeSuffix: '08', nameEn: 'Poondi' },
      { codeSuffix: '09', nameEn: 'Pulicat (Pazhaverkadu)' },
      { codeSuffix: '10', nameEn: 'R.K. Pet' },
      { codeSuffix: '11', nameEn: 'Thiruttani' },
      { codeSuffix: '12', nameEn: 'Uthukottai' }
    ]
  },
  {
    index: 34,
    code: 'TN-TVM',
    nameEn: 'Tiruvannamalai',
    nameTa: 'திருவண்ணாமலை',
    places: [
      { codeSuffix: '01', nameEn: 'Tiruvannamalai' },
      { codeSuffix: '02', nameEn: 'Arni' },
      { codeSuffix: '03', nameEn: 'Chengam' },
      { codeSuffix: '04', nameEn: 'Chetpet' },
      { codeSuffix: '05', nameEn: 'Cheyyar' },
      { codeSuffix: '06', nameEn: 'Jamunamarathur (Jawadhu Hills)' },
      { codeSuffix: '07', nameEn: 'Kalasapakkam' },
      { codeSuffix: '08', nameEn: 'Kilpennathur' },
      { codeSuffix: '09', nameEn: 'Polur' },
      { codeSuffix: '10', nameEn: 'Thandrampattu' },
      { codeSuffix: '11', nameEn: 'Vandavasi' },
      { codeSuffix: '12', nameEn: 'Vembakkam' }
    ]
  },
  {
    index: 35,
    code: 'TN-TVR',
    nameEn: 'Tiruvarur',
    nameTa: 'திருவாரூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Tiruvarur' },
      { codeSuffix: '02', nameEn: 'Kodavasal' },
      { codeSuffix: '03', nameEn: 'Koothanallur' },
      { codeSuffix: '04', nameEn: 'Koradacheri' },
      { codeSuffix: '05', nameEn: 'Mannargudi' },
      { codeSuffix: '06', nameEn: 'Muthupet' },
      { codeSuffix: '07', nameEn: 'Nannilam' },
      { codeSuffix: '08', nameEn: 'Needamangalam' },
      { codeSuffix: '09', nameEn: 'Peralam' },
      { codeSuffix: '10', nameEn: 'Thiruthuraipoondi' },
      { codeSuffix: '11', nameEn: 'Valangaiman' },
      { codeSuffix: '12', nameEn: 'Thirukannamangai' }
    ]
  },
  {
    index: 36,
    code: 'TN-VLR',
    nameEn: 'Vellore',
    nameTa: 'வேலூர்',
    places: [
      { codeSuffix: '01', nameEn: 'Vellore' },
      { codeSuffix: '02', nameEn: 'Anaicut' },
      { codeSuffix: '03', nameEn: 'Bagayam' },
      { codeSuffix: '04', nameEn: 'Gudiyatham' },
      { codeSuffix: '05', nameEn: 'Katpadi' },
      { codeSuffix: '06', nameEn: 'K.V. Kuppam' },
      { codeSuffix: '07', nameEn: 'Odugathur' },
      { codeSuffix: '08', nameEn: 'Pallikonda' },
      { codeSuffix: '09', nameEn: 'Pennathur' },
      { codeSuffix: '10', nameEn: 'Pernambut' },
      { codeSuffix: '11', nameEn: 'Sathuvachari' },
      { codeSuffix: '12', nameEn: 'Veppampattu' }
    ]
  },
  {
    index: 37,
    code: 'TN-VPM',
    nameEn: 'Viluppuram',
    nameTa: 'விழுப்புரம்',
    places: [
      { codeSuffix: '01', nameEn: 'Viluppuram' },
      { codeSuffix: '02', nameEn: 'Gingee' },
      { codeSuffix: '03', nameEn: 'Kandachipuram' },
      { codeSuffix: '04', nameEn: 'Mailam' },
      { codeSuffix: '05', nameEn: 'Marakkanam' },
      { codeSuffix: '06', nameEn: 'Melmalayanur' },
      { codeSuffix: '07', nameEn: 'Tindivanam' },
      { codeSuffix: '08', nameEn: 'Tiruvakkarai' },
      { codeSuffix: '09', nameEn: 'Vanur' },
      { codeSuffix: '10', nameEn: 'Vikravandi' },
      { codeSuffix: '11', nameEn: 'Valavanur' },
      { codeSuffix: '12', nameEn: 'Auroville / Kuilapalayam' }
    ]
  },
  {
    index: 38,
    code: 'TN-VRD',
    nameEn: 'Virudhunagar',
    nameTa: 'விருதுநகர்',
    places: [
      { codeSuffix: '01', nameEn: 'Virudhunagar' },
      { codeSuffix: '02', nameEn: 'Aruppukkottai' },
      { codeSuffix: '03', nameEn: 'Kariapatti' },
      { codeSuffix: '04', nameEn: 'Narikudi' },
      { codeSuffix: '05', nameEn: 'Rajapalayam' },
      { codeSuffix: '06', nameEn: 'Sattur' },
      { codeSuffix: '07', nameEn: 'Sivakasi' },
      { codeSuffix: '08', nameEn: 'Srivilliputhur' },
      { codeSuffix: '09', nameEn: 'Thiruchuli' },
      { codeSuffix: '10', nameEn: 'Vembakottai' },
      { codeSuffix: '11', nameEn: 'Watrap' },
      { codeSuffix: '12', nameEn: 'Seithur' }
    ]
  }
];

function formatTwoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export const TAMIL_NADU_ALL_DISTRICTS_SEED: TamilNaduDistrictSeed[] = RAW_TAMIL_NADU_DISTRICTS.map((d) => {
  const distHex = formatTwoDigits(d.index);
  const districtId = d.id ?? `22222222-2222-4222-8222-2222222221${distHex}`;
  return {
    id: districtId,
    code: d.code,
    nameEn: d.nameEn,
    nameTa: d.nameTa,
    localities: d.places.map((p, idx) => {
      const locHex = formatTwoDigits(idx + 1);
      return {
        id: p.id ?? `33333333-3333-4333-8333-333333${distHex}00${locHex}`,
        code: p.codeOverride ?? `${d.code}-${p.codeSuffix}`,
        nameEn: p.nameEn
      };
    })
  };
});
