import React, { useState, useEffect, useRef } from 'react';
import {
  MessageSquare,
  X,
  Send,
  Sparkles,
  Bot,
  Trash2,
  ShieldAlert,
  Loader2
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';

const STORAGE_KEY = 'mediq_ai_chat_history';

function getInitialSuggestions(role) {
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

function buildWelcomeMessage(user) {
  const firstName = user?.full_name ? ` ${user.full_name.split(' ')[0]}` : '';
  return {
    id: 'welcome',
    role: 'assistant',
    content:
      `Hi${firstName}! I'm **MediQ AI Assistant**.\n\n` +
      `Ask me about live queue status, estimated wait times, hospitals, doctor availability, QR passes, or how to manage your OPD token.`,
    provider: 'mediq-assistant',
    timestamp: new Date().toISOString()
  };
}

// Lightweight safe renderer for **bold**, *italic*, and line breaks (no dangerouslySetInnerHTML)
function renderFormattedText(text) {
  if (!text) return null;
  const lines = String(text).split('\n');

  const renderInline = (line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`${lineIdx}-${idx}`} className="font-bold text-slate-900 dark:text-white">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return (
          <em key={`${lineIdx}-${idx}`} className="italic opacity-90">
            {part.slice(1, -1)}
          </em>
        );
      }
      return <React.Fragment key={`${lineIdx}-${idx}`}>{part}</React.Fragment>;
    });
  };

  return lines.map((line, idx) => (
    <React.Fragment key={idx}>
      {renderInline(line, idx)}
      {idx < lines.length - 1 && <br />}
    </React.Fragment>
  ));
}

export default function MediQChatbot() {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [suggestions, setSuggestions] = useState(() => getInitialSuggestions(user?.role));
  const [messages, setMessages] = useState(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Ignore storage errors
    }
    return [buildWelcomeMessage(user)];
  });

  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    setSuggestions(getInitialSuggestions(user?.role));
  }, [user?.role]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Ignore storage errors
    }
  }, [messages]);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen, messages, loading]);

  const sendMessage = async (rawText) => {
    const text = (rawText ?? input).trim();
    if (!text || loading) return;

    setError(null);
    setInput('');

    const userMsg = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString()
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setLoading(true);

    try {
      const historyPayload = nextMessages
        .filter((m) => m.id !== 'welcome')
        .slice(-10)
        .map(({ role, content }) => ({ role, content }));

      const res = await apiFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: text, history: historyPayload })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      const botMsg = {
        id: `bot-${Date.now()}`,
        role: 'assistant',
        content: data.reply || 'I could not generate a response right now. Please try again.',
        provider: data.provider || 'mediq-assistant',
        timestamp: data.timestamp || new Date().toISOString()
      };

      setMessages((prev) => [...prev, botMsg]);
      if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        setSuggestions(data.suggestions);
      }
    } catch (err) {
      setError(err.message || 'Unable to reach MediQ AI Assistant. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessage();
  };

  const handleClear = () => {
    const welcome = buildWelcomeMessage(user);
    setMessages([welcome]);
    setSuggestions(getInitialSuggestions(user?.role));
    setError(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 flex flex-col items-end">
      {/* Chat Window */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="MediQ AI Assistant"
          className="mb-3 w-[calc(100vw-2rem)] sm:w-[390px] h-[72vh] max-h-[580px] flex flex-col rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl"
        >
          {/* Header */}
          <div className="bg-[#C81E3A] dark:bg-slate-800 px-4 py-3 flex items-center justify-between text-white border-b border-[#A0182E] dark:border-slate-700 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-sm">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-heading font-bold text-sm leading-tight flex items-center gap-1.5">
                  MediQ AI Assistant
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                </h3>
                <p className="text-[11px] text-white/90 dark:text-slate-300 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />
                  Live queue &amp; OPD help
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClear}
                title="Clear conversation"
                className="p-1.5 rounded-lg text-white/90 hover:text-white hover:bg-white/15 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close chat"
                aria-label="Close MediQ AI Assistant"
                className="p-1.5 rounded-lg text-white/90 hover:text-white hover:bg-white/15 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Safety Banner */}
          <div className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/60 flex items-center gap-1.5 text-[10px] font-medium text-amber-900 dark:text-amber-200 shrink-0">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>AI guidance only — not a diagnosis. Emergencies: call 108 / 112.</span>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-slate-50 dark:bg-slate-950/60">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm ${
                      isUser
                        ? 'bg-[#C81E3A] text-white rounded-br-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-bl-sm'
                    }`}
                  >
                    {isUser ? (
                      <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                    ) : (
                      <div className="break-words">{renderFormattedText(msg.content)}</div>
                    )}
                    <div
                      className={`mt-1 text-[9px] flex items-center justify-between gap-2 ${
                        isUser ? 'text-white/75' : 'text-slate-400 dark:text-slate-400'
                      }`}
                    >
                      <span>
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                      {!isUser && msg.provider === 'gemini' && (
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">Gemini</span>
                      )}
                      {!isUser && msg.provider === 'openai' && (
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">OpenAI</span>
                      )}
                      {!isUser && msg.provider === 'mediq-safety' && (
                        <span className="font-semibold text-red-600 dark:text-red-400">Safety Alert</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex justify-start">
                <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-300 flex items-center gap-2 shadow-sm">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                  <span>Thinking...</span>
                </div>
              </div>
            )}

            {error && (
              <div className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-200 rounded-xl px-3 py-2 text-[11px]">
                {error}
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Quick Suggestion Chips */}
          {suggestions.length > 0 && (
            <div className="px-3 py-2 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-1.5 shrink-0">
              {suggestions.slice(0, 4).map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={loading}
                  onClick={() => sendMessage(chip)}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-950/60 text-slate-700 hover:text-emerald-700 dark:text-slate-200 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 transition-colors disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {/* Input Form */}
          <form
            onSubmit={handleSubmit}
            className="p-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              maxLength={1500}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about tokens, hospitals, doctors..."
              className="flex-1 px-3.5 py-2 rounded-xl text-xs bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? 'Close AI Chatbot' : 'Open MediQ AI Chatbot'}
        className="h-14 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-xl shadow-emerald-600/30 flex items-center gap-2 font-heading font-bold text-sm transition-transform hover:scale-105 active:scale-95"
      >
        {isOpen ? (
          <X className="w-6 h-6" />
        ) : (
          <>
            <MessageSquare className="w-5 h-5" />
            <span className="hidden sm:inline">MediQ AI</span>
          </>
        )}
      </button>
    </div>
  );
}
