import { fireEvent, render, screen } from '@testing-library/react-native';
import { OPEN_ORDERS } from '@/preview';
import { picked, resetMocks, router } from '@/test/mocks';
import { formatQuantity, ordersFor, parseQuantity, previewLine, remainingOf, validateDelivery } from './model/delivery';
import { DeliveryScreen } from './ui/delivery-screen';

beforeEach(resetMocks);

const gravel = OPEN_ORDERS[0]!;

describe('the delivery, counted', () => {
  it('reads a quantity with a comma or a point, three decimals at most', () => {
    expect(parseQuantity('12,5')).toBe(12.5);
    expect(parseQuantity(' 7.250 ')).toBe(7.25);
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('1,2345')).toBeNull();
    expect(formatQuantity(7.5)).toBe('7,5');
  });

  it('knows what is still to come on each line — for « all the rest came »', () => {
    expect(remainingOf(gravel)).toEqual({ 'po7-1': '80', 'po7-2': '30' });
  });

  it('lists only the orders expected on the worksite', () => {
    expect(ordersFor('rr117').map((order) => order.reference)).toEqual(['BC-2026-0007', 'BC-2026-0009']);
    expect(ordersFor('villa')).toEqual([]);
  });

  it('says where a line would stand — the API’s own rule', () => {
    const line = gravel.lines[0]!;
    expect(previewLine(line, '80').status).toBe('complete');
    expect(previewLine(line, '50').status).toBe('partial');
    expect(previewLine(line, '81').status).toBe('over');
    expect(previewLine(line, '').status).toBe('partial');
  });

  it('names the first thing wrong', () => {
    expect(validateDelivery(null, {})).toBe('order');
    expect(validateDelivery(gravel, { 'po7-1': ' ', 'po7-2': '' })).toBe('nothing');
    expect(validateDelivery(gravel, { 'po7-1': 'beaucoup' })).toBe('quantity');
    expect(validateDelivery(gravel, { 'po7-1': '80' })).toBeNull();
  });
});

describe('DeliveryScreen', () => {
  it('shows the expected quantities and never a price', async () => {
    await render(<DeliveryScreen />);
    expect(screen.getByText('Aperçu — données fictives')).toBeTruthy();
    expect(screen.getByText(/La livraison n.est pas encore enregistrée/)).toBeTruthy();
    expect(screen.getByText(/Commandé 200 t · déjà reçu 120 t/)).toBeTruthy();
    expect(screen.queryByText(/DT/)).toBeNull();
  });

  it('starts empty, flags more than ordered, refuses an empty truck, then records', async () => {
    await render(<DeliveryScreen />);
    expect(screen.getByLabelText('Quantité reçue : Grave concassée 0/31,5').props.value).toBe('');
    await fireEvent.changeText(screen.getByLabelText('Quantité reçue : Grave concassée 0/31,5'), '95');
    expect(screen.getByText('Plus que commandé')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Quantité reçue : Grave concassée 0/31,5'), '');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(screen.getByText('Indiquez au moins une quantité reçue.')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Quantité reçue : Sable 0/4'), '30');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(screen.getByText(/Livraison de Carrière Ben Arous reçue contre BC-2026-0007/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('fills every line with what is still to come, at one tap', async () => {
    await render(<DeliveryScreen />);
    await fireEvent.press(screen.getByText('Tout le reste est arrivé'));
    expect(screen.getByLabelText('Quantité reçue : Grave concassée 0/31,5').props.value).toBe('80');
    expect(screen.getByLabelText('Quantité reçue : Sable 0/4').props.value).toBe('30');
  });

  it('shows the orders of the worksite chosen, and says when there is none', async () => {
    await render(<DeliveryScreen />);
    expect(screen.queryByText('BC-2026-0011 · Bordures Monastir')).toBeNull();
    await fireEvent.press(screen.getByText('Lotissement Les Oliviers'));
    expect(screen.getByLabelText('Quantité reçue : Bordure T2')).toBeTruthy();
    expect(screen.queryByLabelText('Quantité reçue : Sable 0/4')).toBeNull();

    await fireEvent.press(screen.getByText('Villa Ben Amor'));
    expect(screen.getByText('Aucune commande attendue sur ce chantier.')).toBeTruthy();
  });

  it('photographs the note', async () => {
    picked.photos = [{ uri: 'file:///bl.jpg', name: 'bl.jpg' }];
    await render(<DeliveryScreen />);
    await fireEvent.press(screen.getByText('Prendre'));
    expect(screen.getByLabelText('Photo du bon')).toBeTruthy();
    expect(screen.getByText('Bon photographié')).toBeTruthy();
  });
});
