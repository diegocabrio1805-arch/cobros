import React from 'react';
import { AppSettings } from '../types';
import { convertReceiptForWhatsApp } from '../utils/helpers';

interface ColoredReceiptProps {
  receipt: string;
}

const COLOR_HEX = {
  red: '#dc2626',
  green: '#16a34a',
  blue: '#2563eb',
  darkGreen: '#14532d',
  black: '#000000',
};

export const ColoredReceipt: React.FC<ColoredReceiptProps> = ({ receipt }) => {
  const cleanReceipt = convertReceiptForWhatsApp(receipt || '');

  return (
    <div
      style={{
        fontFamily: "'Consolas', 'Liberation Mono', 'DejaVu Sans Mono', 'Courier New', monospace",
        fontSize: '18.5px',
        fontWeight: 800,
        lineHeight: 1.45,
        color: COLOR_HEX.black,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
    >
      {cleanReceipt.split('\n').map((line, i) => {
        let colorClass = '';
        let colorHex = COLOR_HEX.black;
        const upperLine = line.toUpperCase();

        // Match main translations for Previous Balance, Payment and Current Balance
        if (upperLine.includes('SALDO ANTERIOR') || upperLine.includes('PREVIOUS BALANCE') || upperLine.includes('SOLDE PRÉCÉDENT')) {
          colorClass = 'text-red-600';
          colorHex = COLOR_HEX.red;
        } else if (upperLine.includes('ABONO') || upperLine.includes('PAYMENT') || upperLine.includes('PAIEMENT') || upperLine.includes('PAGAMENTO')) {
          colorClass = 'text-green-600';
          colorHex = COLOR_HEX.green;
        } else if (upperLine.includes('SALDO ACTUAL') || upperLine.includes('CURRENT BALANCE') || upperLine.includes('SOLDE ACTUEL') || upperLine.includes('SALDO ATUAL')) {
          colorClass = 'text-blue-600';
          colorHex = COLOR_HEX.blue;
        } else if (upperLine.includes('DÍAS DE MORA') || upperLine.includes('DIAS DE MORA') || upperLine.includes('DAYS OVERDUE') || upperLine.includes('JOURS DE RETARD') || upperLine.includes('DIAS EM ATRASO')) {
          const match = line.match(/\d+/);
          if (match) {
            const days = parseInt(match[0], 10);
            if (days >= 0 && days <= 20) {
              colorClass = 'text-green-600';
              colorHex = COLOR_HEX.green;
            } else if (days >= 21 && days <= 35) {
              colorClass = 'text-blue-600';
              colorHex = COLOR_HEX.blue;
            } else if (days >= 36) {
              colorClass = 'text-red-600';
              colorHex = COLOR_HEX.red;
            }
          }
        }

        // Special handling for the MÉTODO line to colorize only the value
        if (upperLine.startsWith('MÉTODO:') || upperLine.startsWith('METHOD:') || upperLine.startsWith('MÉTHODE:')) {
          const parts = line.split(':');
          if (parts.length > 1) {
            const label = parts[0];
            const value = parts.slice(1).join(':');
            const upperValue = value.toUpperCase();

            let valueColorClass = '';
            let valueColorHex = COLOR_HEX.black;
            if (upperValue.includes('TRANSFERENCIA') || upperValue.includes('TRANSFER') || upperValue.includes('TRANSFERT') || upperValue.includes('TRANSFERÊNCIA')) {
              valueColorClass = 'text-blue-600';
              valueColorHex = COLOR_HEX.blue;
            } else if (upperValue.includes('EFECTIVO') || upperValue.includes('CASH') || upperValue.includes('ESPÈCES') || upperValue.includes('DINHEIRO')) {
              valueColorClass = 'text-green-600';
              valueColorHex = COLOR_HEX.green;
            }

            return (
              <span key={i} className="block" style={{ display: 'block', color: COLOR_HEX.black }}>
                {label}:
                <span className={valueColorClass} style={{ color: valueColorHex }}>
                  {value}
                </span>
              </span>
            );
          }
        }

        // Special handling for the FECHA line to colorize the day name
        if (upperLine.startsWith('FECHA:') || upperLine.startsWith('DATE:') || upperLine.startsWith('DATE :') || upperLine.startsWith('DATA:')) {
          const parts = line.split(':');
          if (parts.length > 1) {
            const label = parts[0];
            const value = parts.slice(1).join(':');

            const commaIndex = value.indexOf(',');
            if (commaIndex !== -1) {
              const dayName = value.substring(0, commaIndex);
              const restOfDate = value.substring(commaIndex);

              return (
                <span key={i} className="block" style={{ display: 'block', color: COLOR_HEX.black }}>
                  {label}:
                  <span className="text-green-900 font-black" style={{ color: COLOR_HEX.darkGreen, fontWeight: 900 }}>
                    {dayName}
                  </span>
                  {restOfDate}
                </span>
              );
            }
          }
        }

        return (
          <span key={i} className={`block ${colorClass}`} style={{ display: 'block', color: colorHex }}>
            {line.length === 0 ? '\u00A0' : line}
          </span>
        );
      })}
    </div>
  );
};

interface PrintableReceiptCardProps {
  receipt: string;
  settings: AppSettings;
  cardRef: React.RefObject<HTMLDivElement | null>;
  showShareAccount?: boolean;
}

/**
 * Tarjeta de recibo con estilos 100% inline para que html2canvas la capture
 * exactamente igual en localhost, web producción y APK móvil.
 */
export const PrintableReceiptCard: React.FC<PrintableReceiptCardProps> = ({
  receipt,
  settings,
  cardRef,
  showShareAccount = true,
}) => (
  <div
    ref={cardRef}
    style={{
      backgroundColor: '#ffffff',
      padding: '16px 10px',
      border: '2px solid #0f172a',
      borderRadius: '6px',
      color: '#000000',
      fontFamily: "'Consolas', 'Liberation Mono', 'DejaVu Sans Mono', 'Courier New', monospace",
      fontSize: '18.5px',
      fontWeight: 800,
      lineHeight: 1.45,
      whiteSpace: 'pre-wrap',
      width: '384px',
      boxSizing: 'border-box',
    }}
  >
    <div style={{ textAlign: 'center', marginBottom: '12px' }}>
      <h2
        style={{
          fontSize: '28px',
          fontWeight: 900,
          textTransform: 'uppercase',
          margin: 0,
          color: '#000000',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          letterSpacing: '0.02em',
        }}
      >
        {settings.companyName || 'ANEXO COBROS'}
      </h2>
      {settings.companyAlias ? (
        <p
          style={{
            fontSize: '15px',
            textTransform: 'uppercase',
            fontWeight: 700,
            color: '#64748b',
            margin: '4px 0 0 0',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          {settings.companyAlias}
        </p>
      ) : null}
      <div style={{ height: '1px', backgroundColor: '#0f172a', margin: '10px 0' }} />
    </div>

    <ColoredReceipt receipt={receipt || ''} />

    <div
      style={{
        marginTop: '14px',
        paddingTop: '12px',
        borderTop: '1px dashed #94a3b8',
        textAlign: 'center',
      }}
    >
      <p
        style={{
          fontSize: '15px',
          fontWeight: 900,
          textTransform: 'uppercase',
          margin: 0,
          color: '#000000',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        ¡Gracias por su confianza!
      </p>
      {showShareAccount && (
        <p
          style={{
            fontSize: '14px',
            margin: '4px 0 0 0',
            color: '#334155',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          {settings.shareLabel || 'Cuenta'}: {settings.shareValue || ''}
        </p>
      )}
    </div>
  </div>
);
