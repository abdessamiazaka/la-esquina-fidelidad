const jwt = require("jsonwebtoken");
const { GoogleAuth } = require("google-auth-library");

async function getGoogleWalletAccessToken(clientEmail, privateKey) {
  const auth = new GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: privateKey
    },
    scopes: ["https://www.googleapis.com/auth/wallet_object.issuer"]
  });
  const client = await auth.getClient();
  const accessTokenObj = await client.getAccessToken();
  return accessTokenObj.token || accessTokenObj;
}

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

      const accessToken = await getGoogleWalletAccessToken(clientEmail, privateKey);

      let notifiedCount = 0;
      let skippedCount = 0;
      const msgId = `promo_${Date.now()}`;

      for (const rawPhone of phones) {
        const cleanPhone = String(rawPhone || "").replace(/[^a-zA-Z0-9]/g, "");
        if (!cleanPhone) continue;
        const objectId = `${issuerId}.client_${cleanPhone}`;

        try {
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

    // ==================== DATOS DEL CLIENTE PARA SINCRONIZACIÓN / CREACIÓN ====================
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

    // ==================== MODO 2: SINCRONIZACIÓN AUTOMÁTICA DE PUNTOS (PATCH API) ====================
    if (body.action === "sync") {
      const accessToken = await getGoogleWalletAccessToken(clientEmail, privateKey);
      const notifyClient = Boolean(body.notify);

      const patchPayload = {
        accountName: isLoyalVip ? `👑 ${clientName} (CLIENTE FIEL VIP)` : clientName,
        loyaltyPoints: {
          label: "Sellos",
          balance: {
            string: `${points} / ${target}`
          }
        },
        textModulesData: [
          {
            header: isLoyalVip ? `${categoryName} · 👑 CLIENTE FIEL VIP` : categoryName,
            body: isLoyalVip
              ? `${rewardText} | Sello Cliente Fiel activo: Descuentos en todas las ofertas.`
              : rewardText
          }
        ]
      };

      if (notifyClient) {
        patchPayload.messages = [
          {
            id: `pts_${Date.now()}`,
            header: `${businessName} · ${categoryName}`,
            body: `¡Sello actualizado! Ahora tienes ${points} / ${target} sellos en tu tarjeta.`,
            messageType: "TEXT_AND_NOTIFY"
          }
        ];
      }

      const patchRes = await fetch(
        `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(objectId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(patchPayload)
        }
      );

      if (!patchRes.ok) {
        const errDetail = await patchRes.text();
        return {
          statusCode: patchRes.status,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
          body: JSON.stringify({ synced: false, error: errDetail })
        };
      }

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ synced: true, points: `${points} / ${target}` })
      };
    }

    // ==================== MODO 3: CREAR / ACTUALIZAR PASE GOOGLE WALLET ====================
    try {
      const accessToken = await getGoogleWalletAccessToken(clientEmail, privateKey);
      await fetch(
        `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(objectId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            accountName: isLoyalVip ? `👑 ${clientName} (CLIENTE FIEL VIP)` : clientName,
            loyaltyPoints: {
              label: "Sellos",
              balance: {
                string: `${points} / ${target}`
              }
            },
            textModulesData: [
              {
                header: isLoyalVip ? `${categoryName} · 👑 CLIENTE FIEL VIP` : categoryName,
                body: isLoyalVip
                  ? `${rewardText} | Sello Cliente Fiel activo: Descuentos en todas las ofertas.`
                  : rewardText
              }
            ]
          })
        }
      );
    } catch (syncErr) {
      // Si el pase aún no existía en Google Wallet, se creará mediante el enlace JWT abajo
    }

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
