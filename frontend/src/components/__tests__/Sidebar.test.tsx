import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import Sidebar from '../Sidebar';

describe('Sidebar Component', () => {
  it('renders navigation links', () => {
    render(
      <BrowserRouter>
        <Sidebar />
      </BrowserRouter>
    );

    // Check if the logo is present
    expect(screen.getByRole('heading', { name: /AI Clinic/i })).toBeInTheDocument();

    // Check if main navigation links are present
    expect(screen.getByText('Overview')).toBeInTheDocument();
    
    // Check if log out button is present
    expect(screen.getByText('Log out')).toBeInTheDocument();
  });
});
