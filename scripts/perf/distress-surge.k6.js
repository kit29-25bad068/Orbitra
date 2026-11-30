/* global __ENV, __VU, __ITER */
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    distress_surge: {
      executor: 'constant-arrival-rate',
      rate: 100,
      timeUnit: '1s',
      duration: '15s',
      preAllocatedVUs: 30,
      maxVUs: 100
    }
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500']
  }
};

const BASE_URL = __ENV.ORBITRA_BASE_URL || 'http://127.0.0.1:4000/api/v1';
const REGION_ID = __ENV.ORBITRA_REGION_ID;
const DISTRICT_ID = __ENV.ORBITRA_DISTRICT_ID;

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export default function () {
  const res = http.get(`${BASE_URL}/regions`);
  check(res, { 'regions 200': (r) => r.status === 200 });

  if (REGION_ID && DISTRICT_ID) {
    const subId = uuidv4();
    const intake = http.post(
      `${BASE_URL}/distress-requests`,
      JSON.stringify({
        clientSubmissionId: subId,
        regionId: REGION_ID,
        districtId: DISTRICT_ID,
        categoryCode: 'EVACUATION',
        urgencyLevel: 'HIGH',
        affectedCount: 2,
        isSimulated: false,
        addressText: 'K6 Surge Benchmark Street'
      }),
      {
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': subId,
          'X-Client-Device-Token': `k6-dev-${__VU}-${__ITER}`
        }
      }
    );
    check(intake, { 'distress 201': (r) => r.status === 201 });
  }
  sleep(0.05);
}
