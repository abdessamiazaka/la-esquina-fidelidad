const jwt = require("jsonwebtoken");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS"
      },
      body: ""
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const issuerId = process.env.GOOGLE_WALLET_ISSUER_ID || "3388000000023259851";
    const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
    const privateKey = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n");

    if (!clientEmail || !privateKey) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: "Faltan variables GOOGLE_CLIENT_EMAIL o GOOGLE_PRIVATE_KEY en Netlify" })
      };
    }

    const clientName = body.name || "Socio VIP";
    const clientPhone = (body.phone || "VIP").replace(/[^a-zA-Z0-9]/g, "");
    const points = String(body.points ?? 0);
    const target = String(body.target ?? 9);
    const categoryName = body.categoryName || "Corte y Barba";
    const rewardText = body.reward || "La 10ª visita GRATIS";
    const businessName = body.businessName || "Peluquería La Esquina";
    const originUrl = body.origin || "https://la-esquina-fidelidad.netlify.app";

    const classSuffix = "la_esquina_vip_v1";
    const classId = `${issuerId}.${classSuffix}`;
    const objectId = `${issuerId}.client_${clientPhone}`;

    const claims = {
      iss: clientEmail,
      aud: "google",
      origins: [originUrl],
      typ: "savetowallet",
      payload: {
        loyaltyClasses: [
          {
            id: classId,
            issuerName: businessName,
            programName: "LA ESQUINA FIDELIDAD",
            programLogo: {
              sourceUri: {
                uri: "https://cdn-icons-png.flaticon.com/512/3163/3163213.png"
              }
            },
            hexBackgroundColor: "#0f172a",
            reviewStatus: "UNDER_REVIEW"
          }
        ],
        loyaltyObjects: [
          {
            id: objectId,
            classId: classId,
            state: "ACTIVE",
            accountId: clientPhone,
            accountName: clientName,
            loyaltyPoints: {
              label: "Sellos",
              balance: {
                string: `${points} / ${target}`
              }
            },
            barcode: {
              type: "QR_CODE",
              value: `${issuerId}:${clientPhone}`,
              alternateText: clientPhone
            },
            textModulesData: [
              {
                header: categoryName,
                body: rewardText
              }
            ]
          }
        ]
      }
    };

    const token = jwt.sign(claims, privateKey, { algorithm: "RS256" });
    const saveUrl = `https://pay.google.com/gp/v/save/${token}`;

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      },
      body: JSON.stringify({ saveUrl })
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: err.message })
    };
  }
};
