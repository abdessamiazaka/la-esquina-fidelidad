const jwt = require("jsonwebtoken");
const { GoogleAuth } = require("google-auth-library");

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
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ error: "Faltan variables GOOGLE_CLIENT_EMAIL o GOOGLE_PRIVATE_KEY en Netlify" })
      };
    }

    const classSuffix = "la_esquina_vip_v2";
    const classId = `${issuerId}.${classSuffix}`;
    const salonLocations = [{ latitude: 37.7986, longitude: -1.1307 }];

    // ==================== MODO 1: ENVÍO MASIVO DE NOTIFICACIÓN PUSH GOOGLE WALLET ====================
    if (body.action === "broadcast") {
      const messageTitle = body.title || "Peluquería La Esquina";
      const messageBody = body.message || "¡Nueva promoción disponible en tu tarjeta VIP!";
      const phones = Array.isArray(body.phones) ? body.phones : [];

      if (phones.length === 0) {
        return {
          statusCode: 400,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
          body: JSON.stringify({ error: "No hay clientes con teléfono registrado para notificar." })
        };
      }

      const auth = new GoogleAuth({
        credentials: {
          client_email: clientEmail,
          private_key: privateKey
        },
        scopes: ["https://www.googleapis.com/auth/wallet_object.issuer"]
      });

      const client = await auth.getClient();
      const accessTokenObj = await client.getAccessToken();
      const accessToken = accessTokenObj.token || accessTokenObj;

      let notifiedCount = 0;
      let skippedCount = 0;
      const msgId = `promo_${Date.now()}`;

      for (const rawPhone of phones) {
        const cleanPhone = String(rawPhone || "").replace(/[^a-zA-Z0-9]/g, "");
        if (!cleanPhone) continue;
        const objectId = `${issuerId}.client_${cleanPhone}`;

        try {
          // Enviar mensaje con notifyPreference: NOTIFY_ON_UPDATE para activar notificación Push en pantalla de bloqueo
          const patchRes = await fetch(
            `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(objectId)}`,
            {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                messages: [
                  {
                    id: msgId,
                    header: messageTitle,
                    body: messageBody,
                    messageType: "TEXT_AND_NOTIFY"
                  }
                ]
              })
            }
          );

          if (patchRes.ok) {
            notifiedCount++;
          } else {
            skippedCount++;
          }
        } catch (err) {
          skippedCount++;
        }
      }

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({
          success: true,
          notifiedCount,
          skippedCount
        })
      };
    }

    // ==================== MODO 2: CREAR / ACTUALIZAR PASE GOOGLE WALLET ====================
    const clientName = body.name || "Socio VIP";
    const clientPhone = (body.phone || "VIP").replace(/[^a-zA-Z0-9]/g, "");
    const points = String(body.points ?? 0);
    const target = String(body.target ?? 9);
    const categoryName = body.categoryName || "Corte y Barba";
    const rewardText = body.reward || "La 10ª visita GRATIS";
    const businessName = body.businessName || "Peluquería La Esquina";
    const isLoyalVip = Boolean(body.isLoyalVip);
    const originUrl = body.origin || "https://la-esquina-fidelidad.netlify.app";
    const customLogo = (body.logoUrl && body.logoUrl.startsWith("http"))
      ? body.logoUrl
      : "https://cdn-icons-png.flaticon.com/512/1057/1057369.png";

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
                uri: customLogo
              }
            },
            hexBackgroundColor: "#0f172a",
            reviewStatus: "UNDER_REVIEW",
            locations: salonLocations
          }
        ],
        loyaltyObjects: [
          {
            id: objectId,
            classId: classId,
            state: "ACTIVE",
            accountId: clientPhone,
            accountName: isLoyalVip ? `👑 ${clientName} (CLIENTE FIEL VIP)` : clientName,
            locations: salonLocations,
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
                header: isLoyalVip ? `${categoryName} · 👑 CLIENTE FIEL VIP` : categoryName,
                body: isLoyalVip
                  ? `${rewardText} | Sello Cliente Fiel activo: Descuentos en todas las ofertas.`
                  : rewardText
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
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ error: err.message })
    };
  }
};
