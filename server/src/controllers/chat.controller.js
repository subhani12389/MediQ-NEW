import { store } from '../data/store.js';

const EMERGENCY_KEYWORDS = [
  'chest pain',
  'heart attack',
  'can\'t breathe',
  'cant breathe',
  'difficulty breathing',
  'shortness of breath',
  'severe bleeding',
  'unconscious',
  'fainted',
  'stroke',
  'seizure',
  'overdose',
  'suicidal',
  'anaphylaxis',
  'choking'
];

function isEmergencyMessage(text) {
  const lower = text.toLowerCase();
  return EMERGENCY_KEYWORDS.some((kw) => lower.includes(kw));
}

function getDefaultSuggestions(role) {
  if (role === 'receptionist') {
    return ['Live queue summary', 'Doctor availability', 'Paused departments', 'How to add walk-in?'];
  }
  if (role === 'doctor') {
    return ['Live queue summary', 'How to save remarks?', 'Doctor availability', 'Priority rules'];
  }
  if (role === 'admin') {
    return ['Live queue summary', 'Paused departments', 'Hospitals list', 'Doctor availability'];
  }
  return ['Track my token', 'Find hospitals', 'Doctor availability', 'How do I cancel?'];
}

function buildLiveContext(user) {
  const hospitals = store.getHospitals();
  const departments = store.getAllDepartments();
  const doctors = store.getDoctors();
  const stats = store.getQueueAnalytics('hosp-1');

  const hospitalSummary = hospitals
    .map((h) => `- ${h.name} (${h.location}, ${h.city}) — Specialties: ${(h.specialties || []).join(', ')} — Avg wait/patient: ${h.avg_consultation_minutes} mins`)
    .join('\n');

  const deptSummary = departments
    .map((d) => `- ${d.name} (${d.room_no}, ${d.doctor_name}) — Avg ${d.avg_time_minutes} mins — Status: ${d.is_paused ? `PAUSED (${d.pause_reason || 'Temporary break'})` : 'ACTIVE'}`)
    .join('\n');

  const doctorSummary = doctors
    .map((doc) => `- ${doc.name} (${doc.specialty}, ${doc.room_no || 'OPD'}) — Status: ${doc.status}`)
    .join('\n');

  let userContext = 'Visitor (not logged in)';
  let userTokens = [];

  if (user) {
    userContext = `Authenticated ${user.role}: ${user.full_name || user.email}`;
    if (user.role === 'patient') {
      const rawTokens = store.getTokensByPatient(user.id) || [];
      userTokens = rawTokens.slice(0, 5).map((t) => store.getTokenById(t.id)).filter(Boolean);
    }
  }

  const tokenSummary = userTokens.length > 0
    ? userTokens
        .map((t) => `- Token #${t.token_number} (${t.department_name} @ ${t.hospital_name}): status=${t.status.toUpperCase()}, serving=${t.current_serving_token}, people_ahead=${t.people_ahead}, est_wait=${t.estimated_wait_range}, priority=${t.priority}, intent=${t.intent_status}`)
        .join('\n')
    : (user?.role === 'patient' ? 'No tokens generated yet for this patient.' : 'N/A');

  return {
    hospitals,
    departments,
    doctors,
    stats,
    userTokens,
    systemPrompt: `You are MediQ AI Assistant, a helpful, concise, hospital-oriented virtual assistant embedded inside MediQ — a Smart Hospital Queue & Digital Patient Record Management System.

Rules:
- Be concise, calm, and easy to read (use short paragraphs or bullet points).
- Use the live hospital data below to answer queue, token, hospital, department, and doctor questions accurately.
- Never invent private patient details or expose another patient's medical records.
- Never provide definitive medical diagnoses or prescribe medication. For symptom questions, offer safe general guidance only and advise consulting a qualified doctor.
- If the user describes a medical emergency (chest pain, breathing difficulty, severe bleeding, stroke, unconsciousness), immediately instruct them to call emergency services (108 / 112) or visit the nearest ER.
- Explain MediQ features accurately: Online/Walk-in unified queue, real-time Socket.IO updates, priority levels (NORMAL/PRIORITY/EMERGENCY assigned by staff only), "I'm on my way" / "I can't come" intent buttons, QR entry pass, and Digital Patient File & Doctor Remarks.

Current User: ${userContext}

Current User's Tokens (only visible to owner):
${tokenSummary}

Live OPD Summary (City Care Hospital):
- Total tokens: ${stats.totalTokens} | Waiting: ${stats.waitingTokens} | In Consultation: ${stats.inConsultationTokens} | Completed: ${stats.completedTokens} | Cancelled: ${stats.cancelledTokens} | No-show: ${stats.noShowTokens}
- Avg wait: ${stats.avgWaitMinutes} mins | Avg consultation: ${stats.avgConsultationMinutes} mins | Peak hour: ${stats.peakHour}

Hospitals:
${hospitalSummary}

Departments:
${deptSummary}

Doctors:
${doctorSummary}`
  };
}

async function callGemini(apiKey, systemPrompt, message, history = []) {
  const safeHistory = Array.isArray(history)
    ? history.slice(-8).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content || '').slice(0, 1500) }]
      }))
    : [];

  const contents = [
    ...safeHistory,
    { role: 'user', parts: [{ text: message }] }
  ];

  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 450
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
  if (!reply) throw new Error('Empty Gemini response');
  return reply;
}

async function callOpenAI(apiKey, systemPrompt, message, history = []) {
  const safeHistory = Array.isArray(history)
    ? history.slice(-8).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || '').slice(0, 1500)
      }))
    : [];

  const messages = [
    { role: 'system', content: systemPrompt },
    ...safeHistory,
    { role: 'user', content: message }
  ];

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
      max_tokens: 450
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error('Empty OpenAI response');
  return reply;
}

function buildLocalAssistantReply(message, user, ctx) {
  const q = message.toLowerCase().trim();
  const { hospitals, departments, doctors, stats, userTokens } = ctx;

  // 1. Emergency Triage Check (Safety First)
  if (isEmergencyMessage(q)) {
    return {
      reply:
        '🚨 **Emergency Safety Alert**\n\n' +
        'If you or someone near you is experiencing chest pain, trouble breathing, severe bleeding, fainting, or stroke symptoms, **please call emergency services immediately (108 / 112) or go straight to the nearest Emergency Room (ER)**.\n\n' +
        'Do not wait for a regular OPD queue token in an emergency. Authorized hospital staff at the reception desk can also assign **EMERGENCY** priority upon arrival.',
      suggestions: ['Find hospitals', 'Doctor availability']
    };
  }

  // 2. Greetings
  if (/^(hi|hello|hey|namaste|good morning|good afternoon|good evening)\b/.test(q)) {
    const name = user?.full_name ? ` ${user.full_name.split(' ')[0]}` : '';
    return {
      reply:
        `Hello${name}! I'm the **MediQ AI Assistant**.\n\n` +
        `I can help you with:\n` +
        `• Checking live queue status & estimated wait times\n` +
        `• Finding hospitals, departments & doctor availability\n` +
        `• Booking, tracking, or cancelling OPD tokens\n` +
        `• Using QR passes, "I'm on my way", and Digital Patient Files\n\n` +
        `How can I assist you today?`,
      suggestions: getDefaultSuggestions(user?.role)
    };
  }

  // 3. Specific Token Lookup by Number (e.g., "token 103", "#103")
  const tokenNumMatch = q.match(/(?:token\s*#?|#)\s*(\d{2,5})\b/);
  if (tokenNumMatch && !q.includes('cancel') && !q.includes('book') && !q.includes('generate')) {
    const num = tokenNumMatch[1];
    // Ownership enforcement: patients can only see their own token details
    if (user?.role === 'patient') {
      const ownMatch = userTokens.find((t) => String(t.token_number) === num);
      if (!ownMatch) {
        return {
          reply: `For patient privacy, I can only share details for **your own** tokens. Token #${num} isn't linked to your account.\n\nAsk **"Track my token"** to view your active tokens.`,
          suggestions: ['Track my token', 'Find hospitals']
        };
      }
      return {
        reply:
          `🎫 **Token #${ownMatch.token_number}** — ${ownMatch.department_name}\n` +
          `• **Hospital:** ${ownMatch.hospital_name} (${ownMatch.room_no})\n` +
          `• **Status:** ${ownMatch.status.replace('_', ' ').toUpperCase()}\n` +
          `• **Currently Serving:** ${ownMatch.current_serving_token}\n` +
          `• **Patients Ahead:** ${ownMatch.people_ahead}\n` +
          `• **Estimated Wait:** ${ownMatch.estimated_wait_range}\n` +
          `• **Priority:** ${ownMatch.priority}`,
        suggestions: ['How do I cancel?', 'Doctor availability']
      };
    }

    if (user && ['receptionist', 'doctor', 'admin'].includes(user.role)) {
      const found = store.getTokenByRefId(num);
      if (found) {
        return {
          reply:
            `🎫 **Token #${found.token_number}** (${found.patient_type})\n` +
            `• **Patient:** ${found.patient_name}\n` +
            `• **Department:** ${found.department_name} (${found.room_no})\n` +
            `• **Status:** ${found.status.replace('_', ' ').toUpperCase()} | **Priority:** ${found.priority}\n` +
            `• **Patients Ahead:** ${found.people_ahead} | **Est. Wait:** ${found.estimated_wait_range}`,
          suggestions: ['Live queue summary', 'Doctor availability']
        };
      }
      return {
        reply: `I couldn't find Token #${num} in the current queue. Please double-check the token number or scan its QR reference ID on the Reception Control Desk.`,
        suggestions: ['Live queue summary', 'Paused departments']
      };
    }

    return {
      reply: `Please **sign in** to check specific token details. For privacy, individual token positions are only shared with the token owner or authorized hospital staff.`,
      suggestions: ['Find hospitals', 'Live queue summary']
    };
  }

  // 4. Track Own Token
  if (q.includes('my token') || q.includes('track') || q.includes('position') || q.includes('patients ahead') || q.includes('turn')) {
    if (!user) {
      return {
        reply:
          'To track your live token position, please **Sign In** and open **Live Queue Tracker** (`/dashboard`).\n\n' +
          `Current OPD snapshot at **City Care Hospital**: **${stats.waitingTokens}** waiting, **${stats.inConsultationTokens}** in consultation, avg wait **~${stats.avgWaitMinutes} mins**.`,
        suggestions: ['Find hospitals', 'Doctor availability']
      };
    }

    if (user.role === 'patient') {
      const active = userTokens.find((t) => ['waiting', 'called', 'in_consultation'].includes(t.status)) || userTokens[0];
      if (!active) {
        return {
          reply:
            "You don't have an active OPD token yet. Go to **Find Hospitals**, pick a department, and click **Generate Token** to join the live queue from home.",
          suggestions: ['Find hospitals', 'How to book a token?']
        };
      }
      return {
        reply:
          `🎫 **Your Latest Token: #${active.token_number}**\n` +
          `• **Hospital:** ${active.hospital_name}\n` +
          `• **Department:** ${active.department_name} (${active.room_no}, ${active.doctor_name})\n` +
          `• **Status:** ${active.status.replace('_', ' ').toUpperCase()}\n` +
          `• **Currently Serving:** ${active.current_serving_token}\n` +
          `• **Patients Ahead:** ${active.people_ahead}\n` +
          `• **Estimated Wait Range:** ${active.estimated_wait_range}\n\n` +
          `Your dashboard updates in real time—no refresh needed. *(Wait times are estimates and vary by consultation.)*`,
        suggestions: ['How do I cancel?', 'I\'m on my way info', 'Doctor availability']
      };
    }

    return {
      reply:
        `📊 **Live OPD Queue Summary (City Care Hospital)**\n` +
        `• **Total Tokens:** ${stats.totalTokens}\n` +
        `• **Waiting:** ${stats.waitingTokens} | **In Consultation:** ${stats.inConsultationTokens}\n` +
        `• **Completed:** ${stats.completedTokens} | **Cancelled:** ${stats.cancelledTokens} | **No-Show:** ${stats.noShowTokens}\n` +
        `• **Avg Wait:** ${stats.avgWaitMinutes} mins | **Avg Consultation:** ${stats.avgConsultationMinutes} mins\n` +
        `• **Peak Hour:** ${stats.peakHour}`,
      suggestions: ['Doctor availability', 'Paused departments', 'Priority rules']
    };
  }

  // 5. Queue Summary / Stats / Wait Time
  if (q.includes('queue') || q.includes('stat') || q.includes('wait') || q.includes('busy') || q.includes('peak')) {
    return {
      reply:
        `📊 **Live OPD Queue Status**\n` +
        `• **Waiting:** ${stats.waitingTokens} patients\n` +
        `• **In Consultation:** ${stats.inConsultationTokens}\n` +
        `• **Completed Today:** ${stats.completedTokens}\n` +
        `• **Average Wait:** ~${stats.avgWaitMinutes} mins (estimate)\n` +
        `• **Average Consultation:** ~${stats.avgConsultationMinutes} mins\n` +
        `• **Peak OPD Hours:** ${stats.peakHour}\n\n` +
        `Both **online** and **walk-in** patients share the same unified queue.`,
      suggestions: ['Doctor availability', 'Paused departments', 'Find hospitals']
    };
  }

  // 6. Paused Departments
  if (q.includes('pause') || q.includes('closed') || q.includes('resume')) {
    const paused = departments.filter((d) => d.is_paused);
    if (paused.length === 0) {
      return {
        reply: `✅ **No departments are currently paused.** All **${departments.length}** OPD departments are actively accepting tokens.`,
        suggestions: ['Find hospitals', 'Doctor availability']
      };
    }
    const list = paused.map((d) => `• **${d.name}** (${d.room_no}) — Reason: ${d.pause_reason || 'Temporary break'}`).join('\n');
    return {
      reply: `⏸️ **Paused Departments:**\n${list}\n\nYour queue position is preserved while a department is paused.`,
      suggestions: ['Live queue summary', 'Doctor availability']
    };
  }

  // 7. Hospitals & Departments
  if (q.includes('hospital') || q.includes('department') || q.includes('find') || q.includes('book') || q.includes('generate')) {
    const hospList = hospitals
      .map((h) => `• **${h.name}** (${h.location}, ${h.city}) — ${(h.specialties || []).join(', ')} *(~${h.avg_consultation_minutes} mins/patient)*`)
      .join('\n');
    return {
      reply:
        `🏥 **Available Hospitals on MediQ:**\n${hospList}\n\n` +
        `**How to generate a token:**\n` +
        `1. Open **Find Hospitals** from the top menu.\n` +
        `2. Select a hospital and department.\n` +
        `3. Click **Generate Token** to get your live token # and QR entry pass.`,
      suggestions: ['Track my token', 'Doctor availability', 'How do I cancel?']
    };
  }

  // 8. Doctor Availability
  if (q.includes('doctor') || q.includes('available') || q.includes('break') || q.includes('opd room')) {
    const list = doctors
      .map((d) => `• **${d.name}** (${d.specialty}, ${d.room_no || 'OPD'}) — **${d.status}**`)
      .join('\n');
    return {
      reply: `🩺 **Live Doctor Availability:**\n${list}\n\nIf a doctor switches to **ON_BREAK** or **UNAVAILABLE**, patients are notified in real time.`,
      suggestions: ['Live queue summary', 'Find hospitals']
    };
  }

  // 9. Cancel / Skip / "I'm on my way" / "I can't come"
  if (q.includes('cancel') || q.includes('on my way') || q.includes('can\'t come') || q.includes('cant come') || q.includes('miss') || q.includes('no show') || q.includes('no-show')) {
    return {
      reply:
        `🔄 **Managing Your Token**\n` +
        `• **Cancel Token:** Open **Live Queue Tracker** → click **Cancel Token**. Only you (or authorized staff) can cancel your token, and cancelled tokens cannot be recalled.\n` +
        `• **"I'm on my way":** When your turn is approaching, tap **I'm on my way** so reception knows you are heading in.\n` +
        `• **"I can't come":** Applies cancellation rules immediately so the next patient can move up.\n` +
        `• **Missed / No-Show:** If a patient isn't present when called, staff may mark the token **NO_SHOW**.`,
      suggestions: ['Track my token', 'Find hospitals']
    };
  }

  // 10. Walk-in Tokens
  if (q.includes('walk-in') || q.includes('walkin') || q.includes('walk in')) {
    return {
      reply:
        `🚶 **Unified Online & Walk-In Queue**\n` +
        `Receptionists can create walk-in tokens directly from **Reception Control Desk → Create Walk-in Token**.\n\n` +
        `Online and walk-in patients enter the **exact same sequential queue** (e.g., Online #101 → Walk-in #102 → Online #103) with no duplicate numbers.`,
      suggestions: ['Live queue summary', 'Priority rules']
    };
  }

  // 11. Priority Rules
  if (q.includes('priority') || q.includes('emergency') || q.includes('urgent')) {
    return {
      reply:
        `⚡ **Priority Queue Levels**\n` +
        `• **EMERGENCY** — served first (life-threatening / acute cases)\n` +
        `• **PRIORITY** — elevated triage (elderly, critical follow-ups)\n` +
        `• **NORMAL** — standard first-come, first-served order\n\n` +
        `For fairness and safety, **patients cannot assign themselves PRIORITY or EMERGENCY** — only authorized receptionists, doctors, or admins can change priority, and every change is recorded in the audit trail.`,
      suggestions: ['Live queue summary', 'Doctor availability']
    };
  }

  // 12. QR Pass
  if (q.includes('qr') || q.includes('scan') || q.includes('reference')) {
    return {
      reply:
        `📱 **QR Code Token Pass**\n` +
        `Every generated token includes a **QR pass** containing only a secure reference ID (never sensitive medical information).\n\n` +
        `At the hospital, receptionists can enter or scan the reference ID on the **Reception Control Desk** to pull up your token immediately.`,
      suggestions: ['Track my token', 'Find hospitals']
    };
  }

  // 13. Digital Patient File / Remarks / Medical History
  if (q.includes('file') || q.includes('remark') || q.includes('history') || q.includes('prescription') || q.includes('diagnosis') || q.includes('record')) {
    return {
      reply:
        `📋 **Digital Patient File & Doctor Remarks**\n` +
        `• **Patients:** View your own past visits, diagnoses, and doctor instructions under **My Tokens & History → Medical File** (strictly read-only).\n` +
        `• **Doctors:** Open **Open Patient File & Remarks** from the active consultation card or search by name/code/phone on the **Doctor OPD Desk**.\n` +
        `• **Privacy:** Receptionists cannot access detailed medical remarks, and patients cannot view or edit other patients' files.`,
      suggestions: ['Track my token', 'Doctor availability']
    };
  }

  // 14. General Symptoms / Health Questions (safe non-diagnostic guidance)
  if (/(fever|headache|cold|cough|pain|stomach|vomit|dizzy|rash|sore throat|flu|sick|symptom)/.test(q)) {
    return {
      reply:
        `I can't diagnose medical conditions, but here's safe general guidance:\n` +
        `• Rest, stay hydrated, and monitor your symptoms.\n` +
        `• If symptoms persist, worsen, or feel concerning, book an OPD token with a doctor (**General Medicine** or the relevant specialty).\n` +
        `• If symptoms suddenly become severe (breathing trouble, chest pain, high persistent fever, fainting), call **108 / 112** or visit the nearest ER immediately.\n\n` +
        `*Disclaimer: AI assistant information is not a substitute for professional medical advice.*`,
      suggestions: ['Find hospitals', 'Doctor availability']
    };
  }

  // 15. Fallback
  return {
    reply:
      `I can help with anything related to **MediQ**! Try asking me:\n` +
      `• **"Track my token"** — view your live position & wait range\n` +
      `• **"Find hospitals"** — browse hospitals, specialties & wait times\n` +
      `• **"Doctor availability"** — check who is currently in OPD\n` +
      `• **"Live queue summary"** — see waiting, active & completed counts\n` +
      `• **"How do I cancel?"** or **"QR code pass"** or **"Digital Patient File"**`,
    suggestions: getDefaultSuggestions(user?.role)
  };
}

export const sendChatMessage = async (req, res) => {
  try {
    const rawMessage = req.body?.message;
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!rawMessage || typeof rawMessage !== 'string' || !rawMessage.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const message = rawMessage.trim().slice(0, 1500);
    const ctx = buildLiveContext(req.user);

    // Always fast-path urgent emergencies with safety guidance before LLM latency
    if (isEmergencyMessage(message)) {
      const local = buildLocalAssistantReply(message, req.user, ctx);
      return res.json({
        reply: local.reply,
        provider: 'mediq-safety',
        suggestions: local.suggestions,
        timestamp: new Date().toISOString()
      });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    const openAiKey = process.env.OPENAI_API_KEY;

    if (geminiKey) {
      try {
        const reply = await callGemini(geminiKey, ctx.systemPrompt, message, history);
        return res.json({
          reply,
          provider: 'gemini',
          suggestions: getDefaultSuggestions(req.user?.role),
          timestamp: new Date().toISOString()
        });
      } catch (err) {
        console.warn('Gemini chatbot fallback:', err.message);
      }
    }

    if (openAiKey) {
      try {
        const reply = await callOpenAI(openAiKey, ctx.systemPrompt, message, history);
        return res.json({
          reply,
          provider: 'openai',
          suggestions: getDefaultSuggestions(req.user?.role),
          timestamp: new Date().toISOString()
        });
      } catch (err) {
        console.warn('OpenAI chatbot fallback:', err.message);
      }
    }

    const local = buildLocalAssistantReply(message, req.user, ctx);
    return res.json({
      reply: local.reply,
      provider: 'mediq-assistant',
      suggestions: local.suggestions,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Chat error:', error);
    return res.status(500).json({ error: 'Failed to process chat message' });
  }
};
