import http from "http";

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(`http://localhost:5002${path}`, {
      method,
      headers: {
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null });
        } catch (e) {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log("\n========================================================");
  console.log("   LOCATION SELECTION & REGISTRATION VALIDATION TEST SUITE");
  console.log("========================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`✅ [PASS] ${message}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${message}`);
      failed++;
    }
  }

  try {
    // 1. Active countries endpoint
    const countriesRes = await request("GET", "/api/location/countries/active");
    assert(countriesRes.status === 200 && Array.isArray(countriesRes.body) && countriesRes.body.length > 0, 
      "1. GET /api/location/countries/active returns active countries without auth requirement");

    const nigeria = countriesRes.body.find(c => c.name.toLowerCase() === "nigeria");
    assert(!!nigeria, "2. Master data contains active country Nigeria");

    // 2. States filtered by country
    const statesRes = await request("GET", `/api/location/states/active?countryId=${nigeria._id}`);
    assert(statesRes.status === 200 && Array.isArray(statesRes.body) && statesRes.body.length >= 2,
      "3. GET /api/location/states/active?countryId=... returns states belonging to country");

    const kano = statesRes.body.find(s => s.name.toLowerCase() === "kano");
    assert(!!kano, "4. Found state 'Kano' belonging to Nigeria");

    // 3. LGAs filtered by state
    const lgasRes = await request("GET", `/api/location/lgas?stateId=${kano._id}`);
    assert(lgasRes.status === 200 && Array.isArray(lgasRes.body) && lgasRes.body.length >= 1,
      "5. GET /api/location/lgas?stateId=... returns LGAs belonging to Kano");

    const kumbotso = lgasRes.body.find(l => l.name.toLowerCase() === "kumbotso");
    assert(!!kumbotso, "6. Found LGA 'kumbotso' under Kano");

    // 4. Wards filtered by LGA
    const wardsRes = await request("GET", `/api/location/wards?lgaId=${kumbotso._id}`);
    assert(wardsRes.status === 200 && Array.isArray(wardsRes.body) && wardsRes.body.length >= 1,
      "7. GET /api/location/wards?lgaId=... returns wards belonging to kumbotso");

    // 5. Backend registration validation: Invalid country
    const invalidCountryRes = await request("POST", "/api/auth/register", {
      fullName: "Test User",
      email: `test_inv_country_${Date.now()}@example.com`,
      password: "password123",
      phone: "08012345678",
      country: "NonExistentCountryXYZ",
      state: "Kano",
      lga: "kumbotso",
      ward: "sheka"
    });
    assert(invalidCountryRes.status === 400 && invalidCountryRes.body?.message?.includes("country"),
      "8. Registration rejects nonexistent or inactive country");

    // 6. Backend registration validation: State not in country
    const invalidStateRes = await request("POST", "/api/auth/register", {
      fullName: "Test User",
      email: `test_inv_state_${Date.now()}@example.com`,
      password: "password123",
      phone: "08012345678",
      country: "Nigeria",
      state: "California",
      lga: "kumbotso",
      ward: "sheka"
    });
    assert(invalidStateRes.status === 400 && invalidStateRes.body?.message?.includes("state"),
      "9. Registration rejects state that does not belong to selected country");

    // 7. Backend registration validation: LGA not in state
    const invalidLgaRes = await request("POST", "/api/auth/register", {
      fullName: "Test User",
      email: `test_inv_lga_${Date.now()}@example.com`,
      password: "password123",
      phone: "08012345678",
      country: "Nigeria",
      state: "Kano",
      lga: "Ikeja",
      ward: "sheka"
    });
    assert(invalidLgaRes.status === 400 && invalidLgaRes.body?.message?.includes("LGA"),
      "10. Registration rejects LGA that does not belong to selected state");

    // 8. Backend registration validation: LGA provided without state
    const lgaNoStateRes = await request("POST", "/api/auth/register", {
      fullName: "Test User",
      email: `test_lga_nostate_${Date.now()}@example.com`,
      password: "password123",
      phone: "08012345678",
      country: "Nigeria",
      lga: "kumbotso",
      ward: "sheka"
    });
    assert(lgaNoStateRes.status === 400 && lgaNoStateRes.body?.message?.includes("State must be selected"),
      "11. Registration rejects LGA when state is omitted");

    // 9. Valid Registration flow
    const validEmail = `valid_reg_${Date.now()}@example.com`;
    const validRegRes = await request("POST", "/api/auth/register", {
      fullName: "Valid Location User",
      email: validEmail,
      password: "password123",
      phone: "08012345678",
      country: "Nigeria",
      state: "Kano",
      lga: "kumbotso",
      ward: "sheka",
      feeder: "sallari 11kv"
    });
    assert(validRegRes.status === 201 && validRegRes.body?.success === true && validRegRes.body?.user?.state === "Kano",
      "12. Valid registration with verified Country -> State -> LGA succeeds with HTTP 201");

  } catch (err) {
    console.error("Test execution error:", err);
    failed++;
  }

  console.log("\n========================================================");
  console.log(`Results: ${passed} PASSED | ${failed} FAILED`);
  console.log("========================================================\n");

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
