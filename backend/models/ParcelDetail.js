const mongoose = require('mongoose');

const parcelDetailSchema = new mongoose.Schema({
  trackingId: { type: String, required: true, unique: true },
  senderName: { type: String, required: true },
  senderCity: { type: String, required: true },
  receiverName: { type: String, required: true },
  receiverCity: { type: String, required: true },
  receiverPhone: { type: String, required: true },
  receiverAddress: { type: String, required: true },
  weightKg: { type: Number, required: true },
  isFragile: { type: Boolean, default: false },
  specialNotes: { type: String },
  deliveryAttempts: [
    {
      date: { type: Date },
      attemptAt: { type: Date, default: Date.now },
      status: { type: String },
      reason: { type: String },
      notes: { type: String },
    },
  ],
  history: [
    {
      status: String,
      location: String,
      timestamp: { type: Date, default: Date.now },
    },
  ],
});

module.exports = mongoose.model('ParcelDetail', parcelDetailSchema);
