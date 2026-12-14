import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button.js';

interface BrowserSpeechAlternative {
  transcript: string;
}

interface BrowserSpeechResult {
  isFinal: boolean;
  0?: BrowserSpeechAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechResult>;
}

interface BrowserSpeechErrorEvent {
  error?: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechConstructor = new () => BrowserSpeechRecognition;

function getSpeechConstructor(): SpeechConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechConstructor;
    webkitSpeechRecognition?: SpeechConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const LOCALE_BCP47: Record<string, string> = {
  ta: 'ta-IN',
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
  ml: 'ml-IN',
  kn: 'kn-IN'
};

export interface VoiceTranscriptButtonProps {
  locale: string;
  isOnline: boolean;
  disabled?: boolean;
  onAppendTranscript: (spokenText: string) => void;
}

export function VoiceTranscriptButton({
  locale,
  isOnline,
  disabled = false,
  onAppendTranscript
}: VoiceTranscriptButtonProps) {
  const [speechCtor] = useState<SpeechConstructor | null>(() => getSpeechConstructor());
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const cancelledRef = useRef(false);

  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore cleanup abort errors
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const stopListening = (cancel = false) => {
    cancelledRef.current = cancel;
    if (recognitionRef.current) {
      try {
        if (cancel) {
          recognitionRef.current.abort();
        } else {
          recognitionRef.current.stop();
        }
      } catch {
        // ignore stop errors
      }
    }
    setListening(false);
    setInterimText('');
  };

  const startListening = () => {
    if (!speechCtor) {
      setStatusError('Voice input is unavailable in this browser. Type your emergency details manually.');
      return;
    }

    setStatusError(null);
    cancelledRef.current = false;

    try {
      const rec = new speechCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = LOCALE_BCP47[locale] ?? 'en-IN';

      rec.onresult = (event) => {
        if (cancelledRef.current) return;
        let interim = '';
        let finalChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const text = item?.[0]?.transcript?.trim() ?? '';
          if (!text) continue;
          if (item?.isFinal) {
            finalChunk = finalChunk ? `${finalChunk} ${text}` : text;
          } else {
            interim = interim ? `${interim} ${text}` : text;
          }
        }
        setInterimText(interim);
        if (finalChunk) {
          onAppendTranscript(finalChunk);
        }
      };

      rec.onerror = (event) => {
        setListening(false);
        setInterimText('');
        const code = event.error ?? 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setStatusError(
            'Microphone permission was denied. Allow microphone access or type your emergency details manually.'
          );
        } else if (code === 'network') {
          setStatusError(
            'Browser speech recognition needs an active network connection. Please type your emergency details manually.'
          );
        } else if (code === 'no-speech') {
          setStatusError('No speech was detected. Try again closer to the microphone or type manually.');
        } else if (code !== 'aborted') {
          setStatusError(`Voice input could not complete (${code}). Type your description manually.`);
        }
      };

      rec.onend = () => {
        setListening(false);
        setInterimText('');
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setStatusError('Could not start browser speech recognition. Type your emergency description manually.');
    }
  };

  return (
    <div className="rounded-xl border border-[#EAE8F1] bg-[#F4F2FA]/70 p-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {speechCtor ? (
            listening ? (
              <>
                <Button
                  type="button"
                  variant="danger"
                  disabled={disabled}
                  onClick={() => stopListening(false)}
                >
                  Stop Voice Input
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => stopListening(true)}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={disabled}
                onClick={startListening}
              >
                Speak Emergency Details (Voice-to-Text)
              </Button>
            )
          ) : (
            <span
              role="status"
              className="rounded-md bg-amber-100 px-2.5 py-1 font-medium text-amber-950"
            >
              Browser speech recognition unavailable — type manually below
            </span>
          )}
        </div>
        {listening ? (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#D94B55]/10 px-2.5 py-1 font-semibold text-[#D94B55]"
          >
            <span className="h-2 w-2 rounded-full bg-[#D94B55] animate-pulse" aria-hidden="true" />
            Listening ({LOCALE_BCP47[locale] ?? 'en-IN'})...
          </span>
        ) : null}
      </div>

      {!isOnline && speechCtor ? (
        <p className="text-[11px] font-medium text-amber-900">
          Offline note: Browser voice recognition generally does not work offline. Use manual text entry if dictation fails.
        </p>
      ) : null}

      {interimText ? (
        <div
          aria-live="polite"
          className="rounded-lg border border-[#EAE8F1] bg-white px-2.5 py-1.5 text-[#25263A]"
        >
          <span className="font-semibold text-[#6257D9]">Hearing: </span>
          {interimText}
        </div>
      ) : null}

      {statusError ? (
        <p role="alert" className="text-[11px] font-medium text-[#D94B55]">
          {statusError}
        </p>
      ) : null}

      <p className="text-[11px] text-[#77798B]">
        Speech-to-text fills the editable description below. Review before submitting — transcripts are not auto-submitted, no AI classification runs, and raw audio is not recorded or uploaded.
      </p>
    </div>
  );
}

export default VoiceTranscriptButton;
